#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

// Recording state
struct RecordingState {
    is_recording: bool,
    is_paused: bool,
    process: Option<std::process::Child>,
    output_path: String,
}

// ── Settings ─────────────────────────────────────────────────────────────────
//
// Field names are camelCase on the wire so they match the frontend's
// settingsStore exactly. `default` lets older/partial settings files load.

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    video: VideoSettings,
    audio: AudioSettings,
    storage: StorageSettings,
    shortcuts: ShortcutSettings,
    recording: RecordingSettings,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            video: VideoSettings::default(),
            audio: AudioSettings::default(),
            storage: StorageSettings::default(),
            shortcuts: ShortcutSettings::default(),
            recording: RecordingSettings::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct VideoSettings {
    resolution: String, // "native" or "WxH"
    fps: u32,
    bitrate: u32, // Mbps
    format: String,
    encoder: String,
    smart_optimize: bool,
}

impl Default for VideoSettings {
    fn default() -> Self {
        Self {
            resolution: "1920x1080".into(),
            fps: 60,
            bitrate: 25,
            format: "mp4".into(),
            encoder: "libx264".into(),
            smart_optimize: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct AudioSettings {
    system_source: String, // "default" or a PulseAudio monitor source name
    mic_source: String,    // "default", "none" or a PulseAudio source name
    mic_gain: u32,         // 0–100 → +0% … +100%
    output_format: String, // aac | mp3 | flac
    mute_system_audio: bool,
    bitrate: u32, // kbps
}

impl Default for AudioSettings {
    fn default() -> Self {
        Self {
            system_source: "default".into(),
            mic_source: "default".into(),
            mic_gain: 50,
            output_format: "aac".into(),
            mute_system_audio: false,
            bitrate: 256,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct StorageSettings {
    save_path: String,
    auto_save: bool,
    naming_pattern: String,
    #[serde(rename = "diskWarningMB")]
    disk_warning_mb: u32,
}

impl Default for StorageSettings {
    fn default() -> Self {
        Self {
            save_path: "~/Videos/Captures".into(),
            auto_save: true,
            naming_pattern: "Cap_{date}_{time}_{n}".into(),
            disk_warning_mb: 500,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ShortcutSettings {
    start_stop: String,
    pause_resume: String,
    screenshot: String,
    toggle_webcam: String,
    mute_mic: String,
    show_hide: String,
}

impl Default for ShortcutSettings {
    fn default() -> Self {
        Self {
            start_stop: "Ctrl+Alt+R".into(),
            pause_resume: "Ctrl+Alt+P".into(),
            screenshot: "PrintScreen".into(),
            toggle_webcam: "Ctrl+Alt+W".into(),
            mute_mic: "Ctrl+Alt+M".into(),
            show_hide: "Ctrl+Alt+H".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RecordingSettings {
    countdown_timer: String, // "Off" | "3s" | "5s" | "10s"
    show_cursor: String,     // "Always" | "Hidden"
}

impl Default for RecordingSettings {
    fn default() -> Self {
        Self {
            countdown_timer: "Off".into(),
            show_cursor: "Always".into(),
        }
    }
}

// Capture target passed from the frontend (camelCase from JS)
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordingConfig {
    // 0 means the full X screen
    width: u32,
    height: u32,
    output_path: String,
    #[serde(default)]
    capture_x: Option<i32>,
    #[serde(default)]
    capture_y: Option<i32>,
}

// Info about an open window (from wmctrl)
#[derive(Debug, Clone, Serialize)]
struct WindowInfo {
    id: String,
    name: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

// Info about a connected monitor (from xrandr)
#[derive(Debug, Clone, Serialize)]
struct ScreenInfo {
    id: String,
    name: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

// A PulseAudio / PipeWire source (from pactl)
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AudioSource {
    id: String,
    name: String,
    is_monitor: bool,
}

// Disk space info
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiskSpaceInfo {
    available_bytes: u64,
    total_bytes: u64,
    used_bytes: u64,
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/// Expand a leading `~` to $HOME.
fn expand_home(path: &str) -> PathBuf {
    if let Some(rest) = path.strip_prefix('~') {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(format!("{}{}", home, rest));
        }
    }
    PathBuf::from(path)
}

fn display_env() -> String {
    std::env::var("DISPLAY").unwrap_or_else(|_| ":0".to_string())
}

/// Detect screen resolution from xdpyinfo, falling back to 1920x1080.
fn get_screen_size() -> (u32, u32) {
    if let Ok(out) = Command::new("xdpyinfo").output() {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            let trimmed = line.trim_start();
            if trimmed.starts_with("dimensions:") {
                // e.g. "  dimensions:    1920x1080 pixels"
                let parts: Vec<&str> = trimmed.split_whitespace().collect();
                if let Some(dims) = parts.get(1) {
                    let xy: Vec<&str> = dims.split('x').collect();
                    if xy.len() == 2 {
                        if let (Ok(w), Ok(h)) = (xy[0].parse::<u32>(), xy[1].parse::<u32>()) {
                            return (w, h);
                        }
                    }
                }
            }
        }
    }
    (1920, 1080)
}

/// Last few non-empty lines of some ffmpeg stderr output, for error messages.
fn tail_lines(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let start = lines.len().saturating_sub(n);
    lines[start..].join("\n")
}

fn ffmpeg_log_path() -> PathBuf {
    std::env::temp_dir().join("linux-capture-ffmpeg.log")
}

fn read_ffmpeg_log_tail() -> String {
    let mut buf = String::new();
    if let Ok(mut f) = std::fs::File::open(ffmpeg_log_path()) {
        // Only the end of the log is interesting
        if let Ok(len) = f.seek(SeekFrom::End(0)) {
            let _ = f.seek(SeekFrom::Start(len.saturating_sub(8192)));
        }
        let _ = f.read_to_string(&mut buf);
    }
    tail_lines(&buf, 6)
}

fn ffmpeg_missing(e: std::io::Error) -> String {
    format!(
        "Could not run ffmpeg: {}. Make sure ffmpeg is installed (sudo apt install ffmpeg).",
        e
    )
}

/// Run a one-shot ffmpeg capture and turn a failure into a readable error.
fn run_ffmpeg_capture(args: &[String], what: &str) -> Result<(), String> {
    let output = Command::new("ffmpeg")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(ffmpeg_missing)?;

    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = tail_lines(&stderr, 4);
        if detail.is_empty() {
            Err(format!("{} failed (ffmpeg exited with {})", what, output.status))
        } else {
            Err(format!("{} failed: {}", what, detail))
        }
    }
}

fn send_signal(pid: u32, signal: &str) -> Result<(), String> {
    let status = Command::new("kill")
        .args([signal, &pid.to_string()])
        .status()
        .map_err(|e| format!("Failed to signal ffmpeg: {}", e))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Failed to signal ffmpeg ({}); the process may have exited", signal))
    }
}

// ── Screenshots ──────────────────────────────────────────────────────────────

fn screenshot_args(x: i32, y: i32, width: u32, height: u32, draw_mouse: bool, output_path: &str) -> Vec<String> {
    vec![
        "-y".into(),
        "-hide_banner".into(),
        "-loglevel".into(), "error".into(),
        "-f".into(), "x11grab".into(),
        "-draw_mouse".into(), if draw_mouse { "1" } else { "0" }.into(),
        "-video_size".into(), format!("{}x{}", width, height),
        "-i".into(), format!("{}+{},{}", display_env(), x, y),
        "-frames:v".into(), "1".into(),
        output_path.into(),
    ]
}

#[tauri::command]
async fn take_screenshot(output_path: String, draw_mouse: Option<bool>) -> Result<String, String> {
    if let Some(parent) = Path::new(&output_path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create {}: {}", parent.display(), e))?;
    }
    let (width, height) = get_screen_size();
    let args = screenshot_args(0, 0, width, height, draw_mouse.unwrap_or(true), &output_path);
    run_ffmpeg_capture(&args, "Screenshot")?;
    Ok(output_path)
}

#[tauri::command]
async fn take_screenshot_region(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    output_path: String,
    draw_mouse: Option<bool>,
) -> Result<String, String> {
    if width < 2 || height < 2 {
        return Err("The selected area is too small to capture".to_string());
    }
    if let Some(parent) = Path::new(&output_path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create {}: {}", parent.display(), e))?;
    }
    let args = screenshot_args(x.max(0), y.max(0), width, height, draw_mouse.unwrap_or(true), &output_path);
    run_ffmpeg_capture(&args, "Region screenshot")?;
    Ok(output_path)
}

// Copy an image file to the clipboard using xclip or wl-clipboard
#[tauri::command]
fn copy_image_to_clipboard(path: String) -> Result<(), String> {
    // Try wl-clipboard (Wayland) first, fall back to xclip (X11).
    if std::env::var("WAYLAND_DISPLAY").is_ok() {
        let file = std::fs::File::open(&path)
            .map_err(|e| format!("Failed to open image for clipboard: {}", e))?;
        let status = Command::new("wl-copy")
            .args(["--type", "image/png"])
            .stdin(Stdio::from(file))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if let Ok(s) = status {
            if s.success() {
                return Ok(());
            }
        }
        // wl-copy failed – fall through to the xclip fallback below
    }

    let file = std::fs::File::open(&path)
        .map_err(|e| format!("Failed to open image for clipboard: {}", e))?;
    let status = Command::new("xclip")
        .args(["-selection", "clipboard", "-t", "image/png"])
        .stdin(Stdio::from(file))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("Could not run xclip ({}). Install xclip or wl-clipboard.", e))?;

    if status.success() {
        Ok(())
    } else {
        Err("Failed to copy image to clipboard. Install xclip or wl-clipboard.".to_string())
    }
}

// ── File naming ──────────────────────────────────────────────────────────────

/// Build a unique output path from the user's naming pattern.
/// `{date}` and `{time}` come from the frontend (local time); `{n}` is the
/// first number that does not collide with an existing file.
#[tauri::command]
fn resolve_output_path(
    dir: String,
    pattern: String,
    ext: String,
    date: String,
    time: String,
) -> Result<String, String> {
    let dir = expand_home(dir.trim());
    if dir.as_os_str().is_empty() {
        return Err("The save location is empty. Set one in Settings → Storage.".to_string());
    }
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Could not create save folder {}: {}", dir.display(), e))?;

    let mut base: String = pattern
        .replace("{date}", &date)
        .replace("{time}", &time)
        .chars()
        .map(|c| if c == '/' || c == '\0' { '_' } else { c })
        .collect();
    if base.trim().is_empty() || base.trim() == "{n}" {
        base = format!("Capture_{}_{}_{{n}}", date, time);
    }
    let ext = ext.trim_start_matches('.');
    let has_counter = base.contains("{n}");

    for n in 1..10_000u32 {
        let name = if has_counter {
            base.replace("{n}", &format!("{:03}", n))
        } else if n == 1 {
            base.clone()
        } else {
            format!("{}_{}", base, n)
        };
        let candidate = dir.join(format!("{}.{}", name, ext));
        if !candidate.exists() {
            return Ok(candidate.to_string_lossy().to_string());
        }
    }
    Err("Could not find a free file name in the save folder".to_string())
}

/// Move a finished recording to a user-chosen location (auto-save disabled).
#[tauri::command]
fn move_file(from: String, to: String) -> Result<String, String> {
    if from == to {
        return Ok(to);
    }
    if let Some(parent) = Path::new(&to).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if std::fs::rename(&from, &to).is_err() {
        // rename fails across filesystems — copy then remove
        std::fs::copy(&from, &to).map_err(|e| format!("Could not save recording to {}: {}", to, e))?;
        std::fs::remove_file(&from).map_err(|e| format!("Saved, but could not remove temporary file: {}", e))?;
    }
    Ok(to)
}

#[tauri::command]
fn delete_file(path: String) -> Result<(), String> {
    std::fs::remove_file(&path).map_err(|e| format!("Could not delete {}: {}", path, e))
}

// ── Region selector / editor windows ────────────────────────────────────────

#[tauri::command]
async fn show_region_selector(
    app: AppHandle,
    screen_x: Option<i32>,
    screen_y: Option<i32>,
    screen_width: Option<u32>,
    screen_height: Option<u32>,
) -> Result<(), String> {
    let window = app
        .get_webview_window("region-selector")
        .ok_or("Region selector window not found")?;
    // If a specific monitor was chosen, move/size the window to cover it exactly.
    // Otherwise fall back to maximising on the primary display.
    if let (Some(x), Some(y), Some(w), Some(h)) = (screen_x, screen_y, screen_width, screen_height) {
        window
            .set_position(tauri::PhysicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::PhysicalSize::new(w, h))
            .map_err(|e| e.to_string())?;
    } else {
        window.maximize().map_err(|e| e.to_string())?;
    }
    window.set_always_on_top(true).map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    let _ = window.emit("region_selector_opened", ());
    Ok(())
}

#[tauri::command]
async fn hide_region_selector(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("region-selector") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn show_screenshot_editor(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("screenshot-editor")
        .ok_or("Screenshot editor window not found")?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    let _ = window.emit("screenshot_editor_opened", ());
    Ok(())
}

#[tauri::command]
async fn hide_screenshot_editor(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("screenshot-editor") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ── Recording ────────────────────────────────────────────────────────────────

fn parse_resolution(res: &str) -> Option<(u32, u32)> {
    let (w, h) = res.split_once('x')?;
    Some((w.trim().parse().ok()?, h.trim().parse().ok()?))
}

/// Build the complete ffmpeg argument list from the capture target and the
/// user's settings. Every video/audio setting is consumed here.
fn build_recording_args(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    output_path: &str,
    s: &Settings,
) -> Vec<String> {
    let v = &s.video;
    let a = &s.audio;
    let fps = if v.fps == 0 { 30 } else { v.fps };
    let format = v.format.as_str();
    let use_vaapi = format == "mp4" && v.encoder == "h264_vaapi";

    let mut args: Vec<String> = vec![
        "-y".into(),
        "-hide_banner".into(),
        "-loglevel".into(), "error".into(),
        "-nostats".into(),
    ];
    if use_vaapi {
        args.extend(["-vaapi_device".into(), "/dev/dri/renderD128".into()]);
    }

    // Input 0: screen
    let draw_mouse = s.recording.show_cursor != "Hidden";
    args.extend([
        "-thread_queue_size".into(), "1024".into(),
        "-f".into(), "x11grab".into(),
        "-framerate".into(), fps.to_string(),
        "-draw_mouse".into(), if draw_mouse { "1" } else { "0" }.into(),
        "-video_size".into(), format!("{}x{}", width, height),
        "-i".into(), format!("{}+{},{}", display_env(), x, y),
    ]);

    // Audio inputs: system audio (a monitor source) and microphone
    let mut audio_inputs: Vec<(usize, bool)> = vec![]; // (input index, is_mic)
    let mut next_input = 1;
    if !a.mute_system_audio {
        let src = if a.system_source.is_empty() || a.system_source == "default" {
            "@DEFAULT_MONITOR@".to_string()
        } else {
            a.system_source.clone()
        };
        args.extend([
            "-thread_queue_size".into(), "1024".into(),
            "-f".into(), "pulse".into(), "-i".into(), src,
        ]);
        audio_inputs.push((next_input, false));
        next_input += 1;
    }
    if a.mic_source != "none" {
        let src = if a.mic_source.is_empty() { "default".to_string() } else { a.mic_source.clone() };
        args.extend([
            "-thread_queue_size".into(), "1024".into(),
            "-f".into(), "pulse".into(), "-i".into(), src,
        ]);
        audio_inputs.push((next_input, true));
    }

    // Video filter: resolution scaling (encoders need even dimensions)
    let even = "scale=trunc(iw/2)*2:trunc(ih/2)*2";
    let mut vf = match parse_resolution(&v.resolution) {
        // Smart optimisation: never upscale a capture smaller than the target
        Some((tw, th)) if !(v.smart_optimize && width <= tw && height <= th) => format!(
            "scale={}:{}:force_original_aspect_ratio=decrease,{}",
            tw, th, even
        ),
        _ => even.to_string(),
    };
    if use_vaapi {
        vf.push_str(",format=nv12,hwupload");
    }

    let mut filter = format!("[0:v]{}[v]", vf);
    let mic_volume = format!("volume={:.2}", 1.0 + (a.mic_gain.min(100) as f32) / 100.0);
    match audio_inputs.as_slice() {
        [] => {}
        [(idx, is_mic)] => {
            let f = if *is_mic { mic_volume.clone() } else { "anull".to_string() };
            filter.push_str(&format!(";[{}:a]{}[a]", idx, f));
        }
        _ => {
            let mut labels = String::new();
            for (i, (idx, is_mic)) in audio_inputs.iter().enumerate() {
                let f = if *is_mic { mic_volume.clone() } else { "anull".to_string() };
                filter.push_str(&format!(";[{}:a]{}[a{}]", idx, f, i));
                labels.push_str(&format!("[a{}]", i));
            }
            filter.push_str(&format!(
                ";{}amix=inputs={}:duration=longest[a]",
                labels,
                audio_inputs.len()
            ));
        }
    }
    args.extend(["-filter_complex".into(), filter, "-map".into(), "[v]".into()]);
    if !audio_inputs.is_empty() {
        args.extend(["-map".into(), "[a]".into()]);
    }

    // Video codec
    let bitrate = if v.bitrate == 0 { 25 } else { v.bitrate };
    let vb = format!("{}M", bitrate);
    let bufsize = format!("{}M", bitrate * 2);
    match format {
        "webm" => args.extend([
            "-c:v".into(), "libvpx-vp9".into(),
            "-deadline".into(), "realtime".into(),
            "-cpu-used".into(), "8".into(),
            "-row-mt".into(), "1".into(),
            "-b:v".into(), vb,
        ]),
        "mov" => args.extend([
            "-c:v".into(), "prores_ks".into(),
            "-profile:v".into(), "0".into(), // ProRes Proxy: fastest; bitrate is fixed by profile
        ]),
        "avi" => args.extend([
            "-c:v".into(), "mpeg4".into(),
            "-vtag".into(), "xvid".into(),
            "-b:v".into(), vb,
        ]),
        _ => match v.encoder.as_str() {
            "h264_vaapi" => args.extend(["-c:v".into(), "h264_vaapi".into(), "-b:v".into(), vb]),
            "h264_nvenc" => args.extend([
                "-c:v".into(), "h264_nvenc".into(),
                "-b:v".into(), vb,
                "-maxrate".into(), format!("{}M", bitrate),
                "-bufsize".into(), bufsize,
                "-pix_fmt".into(), "yuv420p".into(),
            ]),
            _ => args.extend([
                "-c:v".into(), "libx264".into(),
                "-preset".into(), "ultrafast".into(),
                "-b:v".into(), vb,
                "-maxrate".into(), format!("{}M", bitrate),
                "-bufsize".into(), bufsize,
                "-pix_fmt".into(), "yuv420p".into(),
            ]),
        },
    }

    // Audio codec — some containers only accept specific codecs
    if !audio_inputs.is_empty() {
        let requested = a.output_format.as_str();
        let codec = match (format, requested) {
            ("webm", _) => "libopus",
            ("avi", _) => "libmp3lame",
            ("mov", "flac") => "aac",
            (_, "mp3") => "libmp3lame",
            (_, "flac") => "flac",
            _ => "aac",
        };
        args.extend(["-c:a".into(), codec.into()]);
        if codec == "flac" {
            args.extend(["-strict".into(), "-2".into()]);
        } else {
            let ab = if a.bitrate == 0 { 256 } else { a.bitrate };
            args.extend(["-b:a".into(), format!("{}k", ab)]);
        }
    }

    args.push(output_path.into());
    args
}

#[tauri::command]
async fn start_recording(
    config: RecordingConfig,
    settings: Settings,
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<String, String> {
    if state.lock().map_err(|e| e.to_string())?.is_recording {
        return Err("A recording is already in progress".to_string());
    }

    if let Some(parent) = Path::new(&config.output_path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create output directory: {}", e))?;
    }

    let (width, height) = if config.width == 0 || config.height == 0 {
        get_screen_size()
    } else {
        (config.width, config.height)
    };
    let x = config.capture_x.unwrap_or(0).max(0);
    let y = config.capture_y.unwrap_or(0).max(0);
    let args = build_recording_args(x, y, width, height, &config.output_path, &settings);

    // stderr goes to a log file (a pipe could fill up and stall ffmpeg)
    let log = std::fs::File::create(ffmpeg_log_path())
        .map_err(|e| format!("Could not create ffmpeg log file: {}", e))?;
    let mut child = Command::new("ffmpeg")
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(log))
        .spawn()
        .map_err(ffmpeg_missing)?;

    // ffmpeg fails fast on bad devices/encoders — detect that instead of
    // reporting a recording that isn't happening.
    tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(800)))
        .await
        .ok();
    if let Ok(Some(status)) = child.try_wait() {
        let detail = read_ffmpeg_log_tail();
        let _ = std::fs::remove_file(&config.output_path);
        return Err(if detail.is_empty() {
            format!("ffmpeg stopped immediately ({})", status)
        } else {
            format!("ffmpeg could not start recording:\n{}", detail)
        });
    }

    let mut guard = state.lock().map_err(|e| e.to_string())?;
    if guard.is_recording {
        let _ = child.kill();
        return Err("A recording is already in progress".to_string());
    }
    guard.output_path = config.output_path.clone();
    guard.process = Some(child);
    guard.is_recording = true;
    guard.is_paused = false;
    drop(guard);

    let _ = app.emit("recording_started", &config.output_path);
    Ok(config.output_path)
}

#[tauri::command]
async fn stop_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<String, String> {
    // Take the child and path out of the mutex so we can drop the lock before waiting
    let (child, output_path) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if !guard.is_recording {
            return Err("No recording is in progress".to_string());
        }
        guard.is_recording = false;
        guard.is_paused = false;
        (guard.process.take(), guard.output_path.clone())
    };

    let mut exit_ok = true;
    if let Some(mut child) = child {
        let pid = child.id();
        // A paused (SIGSTOP) process can't handle SIGTERM — resume it first
        let _ = send_signal(pid, "-CONT");
        // SIGTERM → ffmpeg writes the file trailer and exits cleanly
        let _ = send_signal(pid, "-TERM");
        exit_ok = tauri::async_runtime::spawn_blocking(move || {
            let deadline = Instant::now() + Duration::from_secs(15);
            loop {
                match child.try_wait() {
                    Ok(Some(status)) => return status.success() || status.code() == Some(255),
                    Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
                    _ => {
                        let _ = child.kill();
                        let _ = child.wait();
                        return false;
                    }
                }
            }
        })
        .await
        .unwrap_or(false);
    }

    let _ = app.emit("recording_stopped", &output_path);

    let size = std::fs::metadata(&output_path).map(|m| m.len()).unwrap_or(0);
    if size == 0 {
        let detail = read_ffmpeg_log_tail();
        return Err(if detail.is_empty() {
            "The recording file is empty — ffmpeg did not capture anything".to_string()
        } else {
            format!("The recording failed:\n{}", detail)
        });
    }
    if !exit_ok {
        return Err(format!(
            "ffmpeg did not finish cleanly; the file may be incomplete: {}",
            output_path
        ));
    }
    Ok(output_path)
}

#[tauri::command]
async fn pause_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    if !guard.is_recording {
        return Err("No recording is in progress".to_string());
    }
    if guard.is_paused {
        return Ok(());
    }
    let child = guard.process.as_ref().ok_or("Recording process not found")?;
    // SIGSTOP suspends the process
    send_signal(child.id(), "-STOP")?;
    guard.is_paused = true;
    let _ = app.emit("recording_paused", ());
    Ok(())
}

#[tauri::command]
async fn resume_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    if !guard.is_recording {
        return Err("No recording is in progress".to_string());
    }
    let child = guard.process.as_ref().ok_or("Recording process not found")?;
    // SIGCONT resumes a stopped process
    send_signal(child.id(), "-CONT")?;
    guard.is_paused = false;
    let _ = app.emit("recording_resumed", ());
    Ok(())
}

// ── Devices ──────────────────────────────────────────────────────────────────

/// List PulseAudio/PipeWire sources (microphones and output monitors).
#[tauri::command]
fn get_audio_sources() -> Result<Vec<AudioSource>, String> {
    let output = Command::new("pactl")
        .args(["list", "sources"])
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("Could not list audio sources — is pactl installed? ({})", e))?;
    if !output.status.success() {
        return Err(format!(
            "pactl failed: {}",
            tail_lines(&String::from_utf8_lossy(&output.stderr), 2)
        ));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let mut sources = vec![];
    let mut name: Option<String> = None;
    for line in text.lines() {
        let t = line.trim();
        if let Some(n) = t.strip_prefix("Name:") {
            name = Some(n.trim().to_string());
        } else if let Some(d) = t.strip_prefix("Description:") {
            if let Some(id) = name.take() {
                sources.push(AudioSource {
                    is_monitor: id.ends_with(".monitor"),
                    name: d.trim().to_string(),
                    id,
                });
            }
        }
    }
    Ok(sources)
}

/// Toggle mute on the microphone being recorded and report the new state.
#[tauri::command]
fn toggle_mic_mute(source: Option<String>) -> Result<bool, String> {
    let source = match source.as_deref() {
        Some("none") => return Err("No microphone is being recorded (Microphone is set to \"No microphone\")".to_string()),
        Some(s) if !s.is_empty() && s != "default" => s.to_string(),
        _ => "@DEFAULT_SOURCE@".to_string(),
    };
    let out = Command::new("pactl")
        .args(["set-source-mute", &source, "toggle"])
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("Could not run pactl: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "pactl could not toggle audio source {}: {}",
            source,
            tail_lines(&String::from_utf8_lossy(&out.stderr), 2)
        ));
    }
    let out = Command::new("pactl")
        .args(["get-source-mute", &source])
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("Could not run pactl: {}", e))?;
    Ok(String::from_utf8_lossy(&out.stdout).contains("yes"))
}

// ── Image files for the screenshot editor ───────────────────────────────────
//
// The editor reads/writes through these commands rather than the fs plugin so
// any save location the user picks works (the plugin's scope can't match
// hidden folders or paths outside $HOME). Bytes travel as raw IPC bodies.

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(b) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[tauri::command]
fn read_image_file(path: String) -> Result<tauri::ipc::Response, String> {
    let data = std::fs::read(expand_home(&path)).map_err(|e| format!("Could not read {}: {}", path, e))?;
    Ok(tauri::ipc::Response::new(data))
}

/// Body: raw PNG bytes. Header `x-path`: URI-encoded destination path.
/// An empty path writes to the clipboard temp file. Returns the path written.
#[tauri::command]
fn write_image_file(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("Expected raw image bytes".to_string());
    };
    let encoded = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let path = if encoded.is_empty() {
        std::env::temp_dir().join("linux-capture-clipboard.png")
    } else {
        expand_home(&percent_decode(encoded))
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {}", parent.display(), e))?;
    }
    std::fs::write(&path, data).map_err(|e| format!("Could not write {}: {}", path.display(), e))?;
    Ok(path.to_string_lossy().to_string())
}

// ── Settings persistence ─────────────────────────────────────────────────────

fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Could not locate the config directory: {}", e))?;
    Ok(dir.join("settings.json"))
}

/// Returns `None` when settings have never been saved.
#[tauri::command]
fn load_settings(app: AppHandle) -> Result<Option<Settings>, String> {
    let path = settings_file(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("Could not read {}: {}", path.display(), e))?;
    let settings = serde_json::from_str(&text)
        .map_err(|e| format!("Settings file {} is invalid: {}", path.display(), e))?;
    Ok(Some(settings))
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: Settings) -> Result<String, String> {
    let path = settings_file(&app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create {}: {}", parent.display(), e))?;
    }
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    // Write atomically so a crash can't leave a half-written file
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json).map_err(|e| format!("Could not write {}: {}", tmp.display(), e))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("Could not write {}: {}", path.display(), e))?;
    Ok(path.to_string_lossy().to_string())
}

/// Free/total space of the filesystem holding `path` (which may not exist yet).
#[tauri::command]
fn get_disk_space(path: String) -> Result<DiskSpaceInfo, String> {
    let mut p = expand_home(&path);
    while !p.exists() {
        match p.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => p = parent.to_path_buf(),
            _ => return Err(format!("Path {} does not exist", path)),
        }
    }
    let out = Command::new("df")
        .args(["-B1", "--output=avail,size,used"])
        .arg(&p)
        .output()
        .map_err(|e| format!("Could not run df: {}", e))?;
    if !out.status.success() {
        return Err(format!("df failed: {}", tail_lines(&String::from_utf8_lossy(&out.stderr), 2)));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let nums: Vec<u64> = text
        .lines()
        .nth(1)
        .unwrap_or("")
        .split_whitespace()
        .filter_map(|n| n.parse().ok())
        .collect();
    match nums.as_slice() {
        [avail, total, used] => Ok(DiskSpaceInfo {
            available_bytes: *avail,
            total_bytes: *total,
            used_bytes: *used,
        }),
        _ => Err("Could not parse disk usage".to_string()),
    }
}

// ── Window management ────────────────────────────────────────────────────────

#[tauri::command]
async fn hide_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn show_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.show().map_err(|e| e.to_string())?;
        window.unminimize().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Show or hide the main window; returns whether it is now visible.
#[tauri::command]
async fn toggle_main_window(app: AppHandle) -> Result<bool, String> {
    let window = app.get_webview_window("main").ok_or("Main window not found")?;
    if window.is_visible().map_err(|e| e.to_string())? {
        window.hide().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

// The recording-controls pill (window label kept for compatibility)
#[tauri::command]
async fn show_webcam_overlay(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("webcam-overlay")
        .ok_or("Recording controls window not found")?;
    // Position the bar at bottom-center of the screen
    let (screen_w, screen_h) = get_screen_size();
    let win_w: u32 = 400;
    let win_h: u32 = 80;
    let x = (screen_w.saturating_sub(win_w) / 2) as i32;
    let y = (screen_h.saturating_sub(win_h).saturating_sub(24)) as i32;

    window
        .set_size(tauri::Size::Physical(tauri::PhysicalSize { width: win_w, height: win_h }))
        .map_err(|e| e.to_string())?;
    window
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition { x, y }))
        .map_err(|e| e.to_string())?;
    window.set_always_on_top(true).map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.emit("recording_controls_opened", ());
    Ok(())
}

#[tauri::command]
async fn hide_webcam_overlay(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("webcam-overlay") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Show the on-screen webcam bubble so it is captured in the recording.
#[tauri::command]
async fn show_webcam_bubble(app: AppHandle, x: i32, y: i32, width: u32, height: u32) -> Result<(), String> {
    let window = app
        .get_webview_window("webcam-bubble")
        .ok_or("Webcam window not found")?;
    window
        .set_size(tauri::Size::Physical(tauri::PhysicalSize { width: width.max(40), height: height.max(30) }))
        .map_err(|e| e.to_string())?;
    window
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition { x, y }))
        .map_err(|e| e.to_string())?;
    window.set_always_on_top(true).map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.emit("webcam_bubble_opened", ());
    Ok(())
}

#[tauri::command]
async fn hide_webcam_bubble(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("webcam-bubble") {
        let _ = window.emit("webcam_bubble_closed", ());
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn hide_and_show_overlay(app: AppHandle) -> Result<(), String> {
    if let Some(main_window) = app.get_webview_window("main") {
        main_window.hide().map_err(|e| e.to_string())?;
    }
    let overlay = app
        .get_webview_window("webcam-overlay")
        .ok_or("Recording controls window not found")?;
    overlay.show().map_err(|e| e.to_string())?;
    overlay.set_always_on_top(true).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn show_and_hide_overlay(app: AppHandle) -> Result<(), String> {
    if let Some(overlay_window) = app.get_webview_window("webcam-overlay") {
        overlay_window.hide().map_err(|e| e.to_string())?;
    }
    if let Some(main_window) = app.get_webview_window("main") {
        main_window.show().map_err(|e| e.to_string())?;
        main_window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// List open windows using wmctrl
#[tauri::command]
fn get_open_windows() -> Result<Vec<WindowInfo>, String> {
    let output = Command::new("wmctrl")
        .args(["-l", "-G"])
        .output()
        .map_err(|e| format!("Could not list windows — install wmctrl ({})", e))?;
    if !output.status.success() {
        return Err(format!(
            "wmctrl failed: {}",
            tail_lines(&String::from_utf8_lossy(&output.stderr), 2)
        ));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let mut windows = vec![];

    for line in text.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() < 8 {
            continue;
        }

        let id = tokens[0].to_string();
        let desktop: i32 = tokens[1].parse().unwrap_or(0);
        let x: i32 = tokens[2].parse().unwrap_or(0);
        let y: i32 = tokens[3].parse().unwrap_or(0);
        let width: u32 = tokens[4].parse().unwrap_or(0);
        let height: u32 = tokens[5].parse().unwrap_or(0);
        // tokens[6] = hostname, tokens[7..] = window title
        let name = tokens[7..].join(" ");

        // Skip sticky/special windows and very small ones
        if desktop == -1 || width < 50 || height < 50 || name.is_empty() {
            continue;
        }

        windows.push(WindowInfo { id, name, x, y, width, height });
    }

    Ok(windows)
}

// List connected monitors using xrandr
#[tauri::command]
fn get_screens() -> Result<Vec<ScreenInfo>, String> {
    let output = Command::new("xrandr")
        .args(["--query"])
        .output()
        .map_err(|e| format!("Could not list screens — install xrandr ({})", e))?;
    if !output.status.success() {
        return Err(format!(
            "xrandr failed: {}",
            tail_lines(&String::from_utf8_lossy(&output.stderr), 2)
        ));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let mut screens = vec![];

    for line in text.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        // Lines like: "HDMI-1 connected primary 1920x1080+0+0 ..."
        // or: "DP-1 connected 1920x1080+1920+0 ..."
        if parts.len() < 3 || parts[1] != "connected" {
            continue;
        }

        let name = parts[0].to_string();

        // Geometry is either parts[2] (no "primary") or parts[3] (with "primary")
        let geometry = if parts[2] == "primary" {
            parts.get(3).copied().unwrap_or("")
        } else {
            parts[2]
        };

        // Parse "1920x1080+0+0"
        if !geometry.contains('x') || !geometry.contains('+') {
            continue;
        }

        let geom_parts: Vec<&str> = geometry.splitn(3, '+').collect();
        if geom_parts.len() < 3 {
            continue;
        }

        let dims: Vec<&str> = geom_parts[0].splitn(2, 'x').collect();
        if dims.len() != 2 {
            continue;
        }

        let width: u32 = dims[0].parse().unwrap_or(0);
        let height: u32 = dims[1].parse().unwrap_or(0);
        let x: i32 = geom_parts[1].parse().unwrap_or(0);
        let y: i32 = geom_parts[2].parse().unwrap_or(0);

        if width == 0 || height == 0 {
            continue;
        }

        screens.push(ScreenInfo {
            id: name.clone(),
            name: format!("{} ({}x{})", name, width, height),
            x,
            y,
            width,
            height,
        });
    }

    Ok(screens)
}

// Countdown overlay window management
#[tauri::command]
async fn show_countdown_window(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("countdown-overlay")
        .ok_or("Countdown overlay window not found")?;
    window.maximize().map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    window.set_always_on_top(true).map_err(|e| e.to_string())?;
    // Signal the countdown window to start
    window
        .emit("start_countdown", ())
        .map_err(|e| format!("Could not start the countdown: {}", e))?;
    Ok(())
}

#[tauri::command]
async fn hide_countdown_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("countdown-overlay") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Open a folder in the system file manager (created if missing)
#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    let dir = expand_home(&path);
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Could not create folder {}: {}", dir.display(), e))?;
    Command::new("xdg-open")
        .arg(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not open the file manager (xdg-open): {}", e))?;
    Ok(())
}

// Directory management
#[derive(Debug, Clone, Serialize)]
struct DirectoryPaths {
    recordings_path: String,
    screenshots_path: String,
}

#[tauri::command]
fn ensure_directories() -> Result<DirectoryPaths, String> {
    let home = std::env::var("HOME").map_err(|_| "Could not find HOME directory")?;
    let home_path = PathBuf::from(&home);
    let videos_dir = home_path.join("Videos");
    let recordings_dir = videos_dir.join("Captures");
    let screenshots_dir = videos_dir.join("Screenshots");

    std::fs::create_dir_all(&videos_dir)
        .map_err(|e| format!("Failed to create Videos directory: {}", e))?;
    std::fs::create_dir_all(&recordings_dir)
        .map_err(|e| format!("Failed to create Captures directory: {}", e))?;
    std::fs::create_dir_all(&screenshots_dir)
        .map_err(|e| format!("Failed to create Screenshots directory: {}", e))?;

    Ok(DirectoryPaths {
        recordings_path: recordings_dir.to_string_lossy().to_string(),
        screenshots_path: screenshots_dir.to_string_lossy().to_string(),
    })
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            app.manage(Mutex::new(RecordingState {
                is_recording: false,
                is_paused: false,
                process: None,
                output_path: String::new(),
            }));
            Ok(())
        })
        // Closing the main window quits the app; the hidden helper windows
        // (overlays, editor, selector) would otherwise keep it running invisibly.
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::Destroyed = event {
                    // Don't leave an orphaned ffmpeg behind
                    if let Some(state) = window.app_handle().try_state::<Mutex<RecordingState>>() {
                        if let Ok(mut guard) = state.lock() {
                            if let Some(mut child) = guard.process.take() {
                                let _ = send_signal(child.id(), "-CONT");
                                let _ = send_signal(child.id(), "-TERM");
                                let _ = child.wait();
                            }
                        }
                    }
                    window.app_handle().exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            take_screenshot,
            take_screenshot_region,
            copy_image_to_clipboard,
            resolve_output_path,
            move_file,
            delete_file,
            show_region_selector,
            hide_region_selector,
            show_screenshot_editor,
            hide_screenshot_editor,
            start_recording,
            stop_recording,
            pause_recording,
            resume_recording,
            get_audio_sources,
            toggle_mic_mute,
            read_image_file,
            write_image_file,
            get_open_windows,
            get_screens,
            load_settings,
            save_settings,
            get_disk_space,
            hide_main_window,
            show_main_window,
            toggle_main_window,
            show_webcam_overlay,
            hide_webcam_overlay,
            show_webcam_bubble,
            hide_webcam_bubble,
            hide_and_show_overlay,
            show_and_hide_overlay,
            show_countdown_window,
            hide_countdown_window,
            open_folder,
            ensure_directories,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_round_trip_uses_frontend_field_names() {
        let json = serde_json::to_value(Settings::default()).unwrap();
        assert!(json["video"]["smartOptimize"].is_boolean());
        assert!(json["audio"]["muteSystemAudio"].is_boolean());
        assert!(json["storage"]["savePath"].is_string());
        assert!(json["storage"]["diskWarningMB"].is_number());
        assert!(json["recording"]["countdownTimer"].is_string());
        // Partial files fall back to defaults instead of failing
        let s: Settings = serde_json::from_str(r#"{"video":{"fps":24}}"#).unwrap();
        assert_eq!(s.video.fps, 24);
        assert_eq!(s.storage.save_path, "~/Videos/Captures");
    }

    #[test]
    fn recording_args_consume_settings() {
        let mut s = Settings::default();
        s.video.fps = 24;
        s.video.bitrate = 8;
        s.video.resolution = "1280x720".into();
        s.recording.show_cursor = "Hidden".into();
        s.audio.mic_source = "none".into();
        s.audio.output_format = "mp3".into();
        s.audio.bitrate = 192;
        let args = build_recording_args(10, 20, 1920, 1080, "/tmp/out.mp4", &s).join(" ");
        assert!(args.contains("-framerate 24"));
        assert!(args.contains("-draw_mouse 0"));
        assert!(args.contains("-video_size 1920x1080"));
        assert!(args.contains("+10,20"));
        assert!(args.contains("scale=1280:720"));
        assert!(args.contains("-b:v 8M"));
        assert!(args.contains("@DEFAULT_MONITOR@"));
        assert!(args.contains("-c:a libmp3lame -b:a 192k"));
        assert!(!args.contains("volume="));

        // Smart optimisation keeps small captures at native size
        let small = build_recording_args(0, 0, 800, 600, "/tmp/out.mp4", &s).join(" ");
        assert!(!small.contains("scale=1280:720"));

        // Both sources muted/disabled → no audio mapped
        s.audio.mute_system_audio = true;
        let silent = build_recording_args(0, 0, 800, 600, "/tmp/out.webm", &s).join(" ");
        assert!(!silent.contains("[a]"));

        s.video.format = "webm".into();
        s.audio.mute_system_audio = false;
        s.audio.mic_source = "default".into();
        let webm = build_recording_args(0, 0, 800, 600, "/tmp/out.webm", &s).join(" ");
        assert!(webm.contains("libvpx-vp9"));
        assert!(webm.contains("libopus"));
        assert!(webm.contains("amix=inputs=2"));
        assert!(webm.contains("volume=1.50"));
    }

    #[test]
    fn percent_decode_handles_unicode_and_spaces() {
        assert_eq!(percent_decode("%2Fhome%2Fme%2FMy%20Shots%2F%C3%A9.png"), "/home/me/My Shots/é.png");
        assert_eq!(percent_decode("plain%"), "plain%");
        assert_eq!(percent_decode("%é%zz"), "%é%zz");
    }

    #[test]
    fn output_path_uses_naming_pattern_and_counter() {
        let dir = std::env::temp_dir().join(format!("lc-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let d = dir.to_string_lossy().to_string();
        let p1 = resolve_output_path(d.clone(), "Cap_{date}_{n}".into(), "mp4".into(), "2026-01-02".into(), "10-00-00".into()).unwrap();
        assert!(p1.ends_with("Cap_2026-01-02_001.mp4"));
        std::fs::write(&p1, b"x").unwrap();
        let p2 = resolve_output_path(d.clone(), "Cap_{date}_{n}".into(), "mp4".into(), "2026-01-02".into(), "10-00-00".into()).unwrap();
        assert!(p2.ends_with("Cap_2026-01-02_002.mp4"));
        let p3 = resolve_output_path(d, "a/b".into(), "png".into(), "d".into(), "t".into()).unwrap();
        assert!(p3.ends_with("a_b.png"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
