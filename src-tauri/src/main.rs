#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod media_server;
mod video;
mod x11;

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

/// What a recording captures; kept so each segment is started identically.
#[derive(Clone)]
struct CaptureSession {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    settings: Settings,
    // Window being recorded (re-raised and re-located on resume)
    window_id: Option<u32>,
    // We set "always on top" on that window and must undo it at the end
    kept_above: bool,
}

// Recording state. Pausing ends the current ffmpeg segment and resuming
// starts a new one, so paused time is not in the file; on stop the
// segments are joined losslessly into `output_path`.
#[derive(Default)]
struct RecordingState {
    session: Option<CaptureSession>,
    // Running ffmpeg — None while paused
    process: Option<std::process::Child>,
    segments: Vec<PathBuf>,
    output_path: String,
    started_at: Option<Instant>,
    paused_at: Option<Instant>,
    paused_total: Duration,
    // A start/pause/resume/stop is in progress (ffmpeg starting or finalising)
    busy: bool,
    // The busy transition is a stop (repeated stop requests are no-ops)
    stopping: bool,
    // Identifies the recording, so a watchdog never acts on a later one
    session_id: u64,
}

static NEXT_SESSION_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

impl RecordingState {
    fn is_recording(&self) -> bool {
        self.session.is_some()
    }

    /// Recorded time, excluding pauses.
    fn elapsed(&self) -> Duration {
        let Some(started) = self.started_at else { return Duration::ZERO };
        let end = self.paused_at.unwrap_or_else(Instant::now);
        end.saturating_duration_since(started).saturating_sub(self.paused_total)
    }

    /// Path for the next segment: a hidden file next to the final output.
    fn next_segment_path(&self) -> PathBuf {
        segment_path(&self.output_path, self.segments.len())
    }
}

fn segment_path(output_path: &str, index: usize) -> PathBuf {
    let out = Path::new(output_path);
    let stem = out.file_stem().map(|s| s.to_string_lossy()).unwrap_or_default();
    let ext = out.extension().map(|s| s.to_string_lossy()).unwrap_or_default();
    out.with_file_name(format!(".{}.part{}.{}", stem, index, ext))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordingStatus {
    is_recording: bool,
    is_paused: bool,
    elapsed_ms: u64,
}

// Payload of the `recording_stopped` event. `saved` is true when a file
// exists at `path` even if there was an error (e.g. an interrupted recording).
#[derive(Debug, Clone, Serialize)]
struct RecordingResult {
    path: String,
    error: Option<String>,
    saved: bool,
}

impl RecordingResult {
    fn new(path: String, error: Option<String>) -> Self {
        let saved = std::fs::metadata(&path).map(|m| m.len() > 0).unwrap_or(false);
        Self { path, error, saved }
    }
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
    // Record this window: it is brought to the front and kept above others
    #[serde(default)]
    window_id: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordingStarted {
    path: String,
    // The area actually being recorded (absolute screen pixels)
    region: x11::Rect,
    // For window recordings: false if the window could not be confirmed on top
    raised: bool,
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

/// Size of the whole X screen (all monitors), falling back to 1920x1080.
fn get_screen_size() -> (u32, u32) {
    x11::screen_rect().map(|r| (r.width, r.height)).unwrap_or((1920, 1080))
}

/// Clip a capture area to the X screen; x11grab fails outright if any part
/// of the area lies outside it.
fn clip_to_screen(area: x11::Rect) -> Result<x11::Rect, String> {
    let (w, h) = get_screen_size();
    area.intersect(&x11::Rect { x: 0, y: 0, width: w, height: h })
        .ok_or_else(|| "The capture area is outside the visible screen. Click Refresh under Capture Area and pick again.".to_string())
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

fn send_signal(pid: u32, signal: libc::c_int) -> Result<(), String> {
    // SAFETY: kill(2) has no memory-safety preconditions
    if unsafe { libc::kill(pid as libc::pid_t, signal) } == 0 {
        Ok(())
    } else {
        Err(format!(
            "Failed to signal ffmpeg: {}; the process may have exited",
            std::io::Error::last_os_error()
        ))
    }
}

/// Run an external tool and return its stdout, turning a missing binary or a
/// non-zero exit into a readable error.
fn run_tool(program: &str, args: &[&str], missing: &str) -> Result<String, String> {
    let output = Command::new(program)
        .args(args)
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("{} ({})", missing, e))?;
    if !output.status.success() {
        return Err(format!(
            "{} failed: {}",
            program,
            tail_lines(&String::from_utf8_lossy(&output.stderr), 2)
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Run blocking work (process spawns, file I/O) off the async runtime.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

fn window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    app.get_webview_window(label)
        .ok_or_else(|| format!("The {} window was not found", label))
}

fn show_and_focus(window: &WebviewWindow) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())?;
    window.unminimize().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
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
    blocking(move || {
        create_parent_dir(&output_path)?;
        let (width, height) = get_screen_size();
        let args = screenshot_args(0, 0, width, height, draw_mouse.unwrap_or(true), &output_path);
        run_ffmpeg_capture(&args, "Screenshot")?;
        Ok(output_path)
    })
    .await
}

fn create_parent_dir(path: &str) -> Result<(), String> {
    if let Some(parent) = Path::new(path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create {}: {}", parent.display(), e))?;
    }
    Ok(())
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
    blocking(move || {
        create_parent_dir(&output_path)?;
        let args = screenshot_args(x.max(0), y.max(0), width, height, draw_mouse.unwrap_or(true), &output_path);
        run_ffmpeg_capture(&args, "Region screenshot")?;
        Ok(output_path)
    })
    .await
}

/// Screenshot one window: bring it to the front first, then capture its
/// current client area (so covering windows and stale positions don't leak
/// into the image). Returns the path and whether it was confirmed on top.
#[tauri::command]
async fn take_screenshot_window(window_id: u32, output_path: String, draw_mouse: Option<bool>) -> Result<(String, bool), String> {
    blocking(move || {
        create_parent_dir(&output_path)?;
        let (rect, raised) = x11::activate_window(window_id)?;
        let args = screenshot_args(rect.x, rect.y, rect.width, rect.height, draw_mouse.unwrap_or(true), &output_path);
        run_ffmpeg_capture(&args, "Window screenshot")?;
        Ok((output_path, raised))
    })
    .await
}

// Copy an image file to the clipboard using wl-copy (Wayland) or xclip (X11)
#[tauri::command]
async fn copy_image_to_clipboard(path: String) -> Result<(), String> {
    blocking(move || {
        let pipe_file_to = |program: &str, args: &[&str]| -> Result<bool, String> {
            let file = std::fs::File::open(&path)
                .map_err(|e| format!("Failed to open image for clipboard: {}", e))?;
            Ok(Command::new(program)
                .args(args)
                .stdin(Stdio::from(file))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false))
        };
        if std::env::var("WAYLAND_DISPLAY").is_ok() && pipe_file_to("wl-copy", &["--type", "image/png"])? {
            return Ok(());
        }
        if pipe_file_to("xclip", &["-selection", "clipboard", "-t", "image/png"])? {
            return Ok(());
        }
        Err("Failed to copy image to clipboard. Install xclip or wl-clipboard.".to_string())
    })
    .await
}

// ── Cameras ─────────────────────────────────────────────────────────────────

/// Let a window's web view use the camera and microphone. Tauri's Linux
/// webview (WebKitGTK) leaves camera/microphone requests unanswered, and
/// WebKitGTK treats those as denied: getUserMedia() fails and
/// enumerateDevices() lists no cameras. The pages are the app's own, so
/// camera, microphone and device-list requests are granted; screen-sharing
/// requests are not (the app records the screen with ffmpeg).
#[cfg(target_os = "linux")]
fn allow_camera_and_microphone(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use webkit2gtk::glib::prelude::Cast;
        use webkit2gtk::{
            DeviceInfoPermissionRequest, PermissionRequestExt, SettingsExt, UserMediaPermissionRequest,
            UserMediaPermissionRequestExt, WebViewExt,
        };
        let view = webview.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_media_stream(true);
            // Background effects (MediaPipe) process camera frames with WebGL
            settings.set_enable_webgl(true);
        }
        view.connect_permission_request(|_, request| {
            if let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() {
                if media.is_for_audio_device() || media.is_for_video_device() {
                    request.allow();
                    return true;
                }
                return false;
            }
            if request.downcast_ref::<DeviceInfoPermissionRequest>().is_some() {
                request.allow();
                return true;
            }
            false
        });
    });
}

/// A camera as Linux sees it (independent of the web view).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct SystemCamera {
    name: String,
    device: String,
    /// Whether this user may open the device (/dev/videoN permissions)
    accessible: bool,
}

/// Cameras from /sys/class/video4linux. Each camera usually exposes several
/// nodes; only the first of each (index 0) delivers pictures.
fn system_cameras(sysfs: &Path, dev: &Path) -> Vec<SystemCamera> {
    let Ok(entries) = std::fs::read_dir(sysfs) else { return Vec::new() };
    let mut cameras: Vec<SystemCamera> = entries
        .flatten()
        .filter_map(|entry| {
            let node = entry.file_name().to_string_lossy().to_string();
            if !node.starts_with("video") {
                return None;
            }
            let read = |file: &str| std::fs::read_to_string(entry.path().join(file)).ok().map(|s| s.trim().to_string());
            if read("index").is_some_and(|i| i != "0") {
                return None;
            }
            let device = dev.join(&node);
            let accessible = std::fs::OpenOptions::new().read(true).open(&device).is_ok();
            Some(SystemCamera { name: read("name").unwrap_or_else(|| node.clone()), device: device.to_string_lossy().to_string(), accessible })
        })
        .collect();
    cameras.sort_by(|a, b| a.device.cmp(&b.device));
    cameras
}

#[tauri::command]
fn list_cameras() -> Vec<SystemCamera> {
    system_cameras(Path::new("/sys/class/video4linux"), Path::new("/dev"))
}

/// Copy text (e.g. a file path) to the clipboard with wl-copy or xclip.
#[tauri::command]
async fn copy_text_to_clipboard(text: String) -> Result<(), String> {
    blocking(move || {
        let pipe_to = |program: &str, args: &[&str]| -> bool {
            let Ok(mut child) = Command::new(program)
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            else {
                return false;
            };
            let written = child.stdin.take().map(|mut stdin| stdin.write_all(text.as_bytes()).is_ok()).unwrap_or(false);
            written && child.wait().map(|s| s.success()).unwrap_or(false)
        };
        if std::env::var("WAYLAND_DISPLAY").is_ok() && pipe_to("wl-copy", &[]) {
            return Ok(());
        }
        if pipe_to("xclip", &["-selection", "clipboard"]) {
            return Ok(());
        }
        Err("Failed to copy to the clipboard. Install xclip or wl-clipboard.".to_string())
    })
    .await
}

/// Run xdg-open on `target` without waiting, reaping it when it exits.
fn xdg_open(target: &Path) -> std::io::Result<()> {
    let mut child = Command::new("xdg-open")
        .arg(target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// Play a recording in the desktop's default video player. Only video
/// files: xdg-open could otherwise launch scripts or .desktop files.
#[tauri::command]
fn open_file(path: String) -> Result<(), String> {
    const VIDEO: [&str; 7] = ["mp4", "webm", "mkv", "mov", "avi", "m4v", "gif"];
    let file = expand_home(&path);
    let is_video = file.extension().and_then(|e| e.to_str()).is_some_and(|e| VIDEO.contains(&e.to_ascii_lowercase().as_str()));
    if !is_video {
        return Err(format!("Only video files can be played from the app: {}", file.display()));
    }
    if !file.is_file() {
        return Err(format!("The file was not found: {}", file.display()));
    }
    xdg_open(&file).map_err(|e| format!("Could not open the file with its default app (xdg-open): {}", e))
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

// ── Region selector / editor windows ────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RegionSelectorOpened {
    purpose: String,
    screen_x: i32,
    screen_y: i32,
    // Frozen image of the monitor, shown behind the selection so it works
    // even without a compositor (where a transparent window shows black)
    background: Option<String>,
}

/// `purpose` is "screenshot" or "record"; it is passed back to the selector.
/// Without an explicit monitor, the primary monitor is used.
#[tauri::command]
async fn show_region_selector(
    app: AppHandle,
    purpose: String,
    screen_x: Option<i32>,
    screen_y: Option<i32>,
    screen_width: Option<u32>,
    screen_height: Option<u32>,
) -> Result<(), String> {
    let area = match (screen_x, screen_y, screen_width, screen_height) {
        (Some(x), Some(y), Some(width), Some(height)) => x11::Rect { x, y, width, height },
        _ => blocking(|| {
            let m = x11::monitors()?.into_iter().next().ok_or("No screen found")?;
            Ok(x11::Rect { x: m.x, y: m.y, width: m.width, height: m.height })
        })
        .await?,
    };

    // Capture the monitor before the selector covers it (best effort)
    let background = blocking(move || {
        let path = std::env::temp_dir().join("linux-capture-region-backdrop.png");
        let path_str = path.to_string_lossy().to_string();
        let args = screenshot_args(area.x, area.y, area.width, area.height, false, &path_str);
        Ok(run_ffmpeg_capture(&args, "Region backdrop").ok().map(|_| path_str))
    })
    .await?;

    let window = window(&app, "region-selector")?;
    window
        .set_position(tauri::PhysicalPosition::new(area.x, area.y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(tauri::PhysicalSize::new(area.width, area.height))
        .map_err(|e| e.to_string())?;
    window.set_always_on_top(true).map_err(|e| e.to_string())?;
    show_and_focus(&window)?;
    let _ = window.emit(
        "region_selector_opened",
        RegionSelectorOpened { purpose, screen_x: area.x, screen_y: area.y, background },
    );
    Ok(())
}

#[tauri::command]
async fn show_screenshot_editor(app: AppHandle, path: String) -> Result<(), String> {
    let window = window(&app, "screenshot-editor")?;
    show_and_focus(&window)?;
    let _ = window.emit("screenshot_editor_opened", path);
    Ok(())
}

/// Hide one of the app's windows. `window_hidden` (payload: the label) is
/// broadcast so the window can release resources such as the camera.
#[tauri::command]
async fn hide_window(app: AppHandle, label: String) -> Result<(), String> {
    const HIDEABLE: [&str; 7] = [
        "main",
        "webcam-overlay",
        "webcam-bubble",
        "countdown-overlay",
        "region-selector",
        "screenshot-editor",
        "video-editor",
    ];
    if !HIDEABLE.contains(&label.as_str()) {
        return Err(format!("Unknown window: {}", label));
    }
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.emit("window_hidden", &label);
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

/// Spawn ffmpeg for one segment and make sure it didn't fail right away
/// (bad device/encoder), so we never report a recording that isn't happening.
async fn spawn_segment(session: &CaptureSession, path: &Path) -> Result<std::process::Child, String> {
    let path_str = path.to_string_lossy().to_string();
    let args = build_recording_args(session.x, session.y, session.width, session.height, &path_str, &session.settings);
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

    blocking(|| {
        std::thread::sleep(Duration::from_millis(800));
        Ok(())
    })
    .await?;
    if let Ok(Some(status)) = child.try_wait() {
        let detail = read_ffmpeg_log_tail();
        let _ = std::fs::remove_file(path);
        return Err(if detail.is_empty() {
            format!("ffmpeg stopped immediately ({})", status)
        } else {
            format!("ffmpeg could not start recording:\n{}", detail)
        });
    }
    Ok(child)
}

/// Ask ffmpeg to finish its file (SIGTERM → trailer written) and wait up to
/// 15 s. Returns whether it exited cleanly.
async fn finish_segment(child: std::process::Child) -> bool {
    blocking(move || Ok(finish_segment_blocking(child))).await.unwrap_or(false)
}

fn finish_segment_blocking(mut child: std::process::Child) -> bool {
    let _ = send_signal(child.id(), libc::SIGTERM);
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        match child.try_wait() {
            // ffmpeg exits with 255 when interrupted by a signal
            Ok(Some(status)) => return status.success() || status.code() == Some(255),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

/// Join the recorded segments into the final file and remove them.
fn join_segments(segments: &[PathBuf], output_path: &str) -> Result<(), String> {
    let non_empty: Vec<&PathBuf> = segments
        .iter()
        .filter(|p| std::fs::metadata(p).map(|m| m.len() > 0).unwrap_or(false))
        .collect();
    let result = match non_empty.as_slice() {
        [] => Err(match read_ffmpeg_log_tail() {
            d if d.is_empty() => "The recording file is empty — ffmpeg did not capture anything".to_string(),
            d => format!("The recording failed:\n{}", d),
        }),
        [only] => std::fs::rename(only, output_path)
            .map_err(|e| format!("Could not save the recording to {}: {}", output_path, e)),
        many => {
            let list_path = Path::new(output_path).with_extension("concat.txt");
            // concat demuxer list; single quotes in paths are escaped as '\''
            let list: String = many
                .iter()
                .map(|p| format!("file '{}'\n", p.to_string_lossy().replace('\'', r"'\''")))
                .collect();
            std::fs::write(&list_path, list).map_err(|e| format!("Could not write the segment list: {}", e))?;
            let args: Vec<String> = [
                "-y", "-hide_banner", "-loglevel", "error",
                "-f", "concat", "-safe", "0", "-i",
            ]
            .iter()
            .map(|s| s.to_string())
            .chain([
                list_path.to_string_lossy().to_string(),
                "-c".into(),
                "copy".into(),
                output_path.to_string(),
            ])
            .collect();
            let joined = run_ffmpeg_capture(&args, "Joining the recorded parts");
            let _ = std::fs::remove_file(&list_path);
            joined
        }
    };
    // Keep the parts if joining failed so nothing is lost
    if result.is_ok() {
        for p in segments {
            let _ = std::fs::remove_file(p);
        }
    }
    result
}

/// Mark the state busy for a transition, failing if another is running.
fn begin_transition(state: &Mutex<RecordingState>) -> Result<std::sync::MutexGuard<'_, RecordingState>, String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    if guard.busy {
        return Err("The recorder is busy finishing the previous action — try again in a moment".to_string());
    }
    guard.busy = true;
    Ok(guard)
}

fn end_transition(state: &Mutex<RecordingState>) {
    if let Ok(mut guard) = state.lock() {
        guard.busy = false;
        guard.stopping = false;
    }
}

#[tauri::command]
async fn start_recording(
    config: RecordingConfig,
    settings: Settings,
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<RecordingStarted, String> {
    {
        let guard = begin_transition(&state)?;
        if guard.is_recording() {
            drop(guard);
            end_transition(&state);
            return Err("A recording is already in progress".to_string());
        }
    }
    let result = async {
        create_parent_dir(&config.output_path)?;
        let (region, raised, kept_above) = match config.window_id {
            Some(id) => {
                // Bring the window to the front and keep it there for the recording
                let (rect, raised) = blocking(move || x11::activate_window(id)).await?;
                let kept_above = blocking(move || x11::set_keep_above(id, true)).await.unwrap_or(false);
                (rect, raised, kept_above)
            }
            None => {
                let (sw, sh) = get_screen_size();
                let area = if config.width == 0 || config.height == 0 {
                    x11::Rect { x: 0, y: 0, width: sw, height: sh }
                } else {
                    x11::Rect {
                        x: config.capture_x.unwrap_or(0),
                        y: config.capture_y.unwrap_or(0),
                        width: config.width,
                        height: config.height,
                    }
                };
                (clip_to_screen(area)?, true, false)
            }
        };
        let session = CaptureSession {
            x: region.x,
            y: region.y,
            width: region.width,
            height: region.height,
            settings,
            window_id: config.window_id,
            kept_above,
        };
        let first = segment_path(&config.output_path, 0);
        let child = match spawn_segment(&session, &first).await {
            Ok(child) => child,
            Err(e) => {
                release_window(&session);
                return Err(e);
            }
        };
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let session_id = NEXT_SESSION_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        *guard = RecordingState {
            session: Some(session),
            process: Some(child),
            segments: vec![first],
            output_path: config.output_path.clone(),
            started_at: Some(Instant::now()),
            busy: true, // cleared by end_transition below
            session_id,
            ..Default::default()
        };
        Ok::<_, String>((session_id, region, raised))
    }
    .await;
    end_transition(&state);
    let (session_id, region, raised) = result?;
    spawn_watchdog(app.clone(), session_id);
    refresh_tray(&app);

    let _ = app.emit("recording_started", &config.output_path);
    Ok(RecordingStarted { path: config.output_path, region, raised })
}

/// Undo "keep above" on a recorded window.
fn release_window(session: &CaptureSession) {
    if let (Some(id), true) = (session.window_id, session.kept_above) {
        let _ = x11::set_keep_above(id, false);
    }
}

/// Stop the recording. The outcome (saved path or what went wrong) is
/// delivered to every window through the `recording_stopped` event; an
/// error is returned only when there was nothing to stop. A repeated stop
/// while the file is being finalised is a no-op.
#[tauri::command]
async fn stop_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let (child, segments, output_path, session) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.stopping {
            return Ok(()); // already stopping; the result is on its way
        }
        if !guard.is_recording() {
            return Err("No recording is in progress".to_string());
        }
        if guard.busy {
            return Err("The recorder is busy finishing the previous action — try again in a moment".to_string());
        }
        let taken = std::mem::take(&mut *guard);
        guard.busy = true;
        guard.stopping = true;
        (taken.process, taken.segments, taken.output_path, taken.session)
    };
    refresh_tray(&app);

    let exit_ok = match child {
        Some(child) => finish_segment(child).await,
        None => true, // paused: the last segment is already finished
    };
    if let Some(session) = session {
        let _ = blocking(move || {
            release_window(&session);
            Ok(())
        })
        .await;
    }

    let path = output_path.clone();
    let segs = segments.clone();
    let joined = blocking(move || join_segments(&segs, &path)).await;
    let error = match joined {
        Err(e) => Some(e),
        Ok(()) if !exit_ok => Some(format!("ffmpeg did not finish cleanly; the file may be incomplete: {}", output_path)),
        Ok(()) => None,
    };

    end_transition(&state);
    refresh_tray(&app);
    let _ = app.emit("recording_stopped", RecordingResult::new(output_path, error));
    Ok(())
}

/// If ffmpeg has exited by itself (not during a pause/resume/stop), take the
/// recording out of `state` — leaving it marked as stopping — and return it.
fn take_if_crashed(state: &mut RecordingState) -> Option<(RecordingState, std::process::ExitStatus)> {
    if state.busy {
        return None; // pause/resume/stop in progress
    }
    let status = state.process.as_mut()?.try_wait().ok()??; // None: running or paused
    let taken = std::mem::take(state);
    state.busy = true;
    state.stopping = true;
    Some((taken, status))
}

/// Stop recording automatically below this much free space, so ffmpeg can
/// still write the file's index. A file cut off by a full disk (e.g. an MP4
/// without its moov atom) is unplayable in its entirety.
const DISK_STOP_BYTES: u64 = 150 * 1024 * 1024;

#[derive(Debug, PartialEq)]
enum DiskAction {
    Ok,
    Warn,
    Stop,
}

fn disk_action(available: u64, warn_threshold: u64) -> DiskAction {
    if available < DISK_STOP_BYTES {
        DiskAction::Stop
    } else if available < warn_threshold {
        DiskAction::Warn
    } else {
        DiskAction::Ok
    }
}

fn mb(bytes: u64) -> u64 {
    bytes / 1024 / 1024
}

/// Watch a recording (every second) for ffmpeg exiting on its own — device
/// unplugged, audio server gone, X error — and (every 5 s) for the disk
/// filling up. Either way, save what was captured and say why it stopped,
/// instead of showing "Recording" indefinitely or losing the file.
fn spawn_watchdog(app: AppHandle, session_id: u64) {
    std::thread::spawn(move || {
        let mut tick: u64 = 0;
        let mut warned = false;
        loop {
            std::thread::sleep(Duration::from_secs(1));
            tick += 1;
            let state = app.state::<Mutex<RecordingState>>();
            let Ok(mut guard) = state.lock() else { return };
            if guard.session_id != session_id || !guard.is_recording() {
                return; // stopped normally, or a different recording
            }

            if let Some((taken, status)) = take_if_crashed(&mut guard) {
                drop(guard);
                let detail = read_ffmpeg_log_tail();
                let reason = if detail.is_empty() {
                    format!("ffmpeg exited unexpectedly ({})", status)
                } else {
                    detail
                };
                finish_interrupted(&app, taken, format!("The recording stopped unexpectedly: {}", reason));
                return;
            }

            // Disk check every 5 s (skipped while paused or mid-transition)
            if tick % 5 != 0 || guard.busy || guard.process.is_none() {
                continue;
            }
            let dir = Path::new(&guard.output_path)
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            let warn_at = guard
                .session
                .as_ref()
                .map(|s| s.settings.storage.disk_warning_mb as u64 * 1024 * 1024)
                .unwrap_or(0);
            let Ok(space) = disk_space(&dir) else { continue };
            match disk_action(space.available_bytes, warn_at) {
                DiskAction::Ok => {}
                DiskAction::Warn => {
                    if !warned {
                        warned = true;
                        let _ = app.emit("recording_disk_low", mb(space.available_bytes));
                    }
                }
                DiskAction::Stop => {
                    let mut taken = std::mem::take(&mut *guard);
                    guard.busy = true;
                    guard.stopping = true;
                    drop(guard);
                    if let Some(child) = taken.process.take() {
                        finish_segment_blocking(child);
                    }
                    let reason = format!(
                        "The recording was stopped automatically because the disk is almost full (only {} MB free).",
                        mb(space.available_bytes)
                    );
                    finish_interrupted(&app, taken, reason);
                    return;
                }
            }
        }
    });
}

/// Save the parts of a recording that ended abnormally and report `reason`.
fn finish_interrupted(app: &AppHandle, taken: RecordingState, reason: String) {
    if let Some(session) = &taken.session {
        release_window(session);
    }
    let error = match join_segments(&taken.segments, &taken.output_path) {
        Ok(()) => format!("{}\nEverything captured until then was saved to {}", reason, taken.output_path),
        Err(e) => format!("{}\n{}", reason, e),
    };
    end_transition(&app.state::<Mutex<RecordingState>>());
    refresh_tray(app);
    let _ = app.emit("recording_stopped", RecordingResult::new(taken.output_path, Some(error)));
}

/// Pause by finishing the current segment; nothing is captured until resume.
#[tauri::command]
async fn pause_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let child = {
        let mut guard = begin_transition(&state)?;
        if !guard.is_recording() || guard.paused_at.is_some() {
            let recording = guard.is_recording();
            drop(guard);
            end_transition(&state);
            return if recording { Ok(()) } else { Err("No recording is in progress".to_string()) };
        }
        guard.paused_at = Some(Instant::now());
        guard.process.take()
    };
    let _ = app.emit("recording_paused", ());
    let clean = match child {
        Some(child) => finish_segment(child).await,
        None => true,
    };
    end_transition(&state);
    refresh_tray(&app);
    if clean {
        Ok(())
    } else {
        Err("The recorder did not pause cleanly; the part recorded so far may be incomplete".to_string())
    }
}

/// Resume by starting a new segment with the same capture settings.
#[tauri::command]
async fn resume_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let (session, next) = {
        let guard = begin_transition(&state)?;
        let (Some(session), Some(_)) = (guard.session.clone(), guard.paused_at) else {
            let recording = guard.is_recording();
            drop(guard);
            end_transition(&state);
            return if recording { Ok(()) } else { Err("No recording is in progress".to_string()) };
        };
        (session, guard.next_segment_path())
    };
    let mut session = session;
    if let Some(id) = session.window_id {
        match blocking(move || x11::activate_window(id)).await {
            Ok((rect, _)) => {
                // Follow the window if it moved while paused; the size stays the
                // same so the recorded parts can be joined without re-encoding
                let (sw, sh) = get_screen_size();
                session.x = rect.x.clamp(0, (sw - session.width.min(sw)) as i32);
                session.y = rect.y.clamp(0, (sh - session.height.min(sh)) as i32);
            }
            Err(e) => {
                end_transition(&state);
                return Err(format!("Could not resume recording the window: {}", e));
            }
        }
    }
    let spawned = spawn_segment(&session, &next).await;
    let result = spawned.and_then(|child| {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some(paused_at) = guard.paused_at.take() {
            guard.paused_total += paused_at.elapsed();
        }
        guard.process = Some(child);
        guard.segments.push(next);
        guard.session = Some(session);
        Ok(())
    });
    end_transition(&state);
    refresh_tray(&app);
    result?;
    let _ = app.emit("recording_resumed", ());
    Ok(())
}

/// Current recording state, so any window can show an accurate timer.
#[tauri::command]
fn get_recording_status(state: State<'_, Mutex<RecordingState>>) -> Result<RecordingStatus, String> {
    let guard = state.lock().map_err(|e| e.to_string())?;
    Ok(RecordingStatus {
        is_recording: guard.is_recording(),
        is_paused: guard.paused_at.is_some(),
        elapsed_ms: guard.elapsed().as_millis() as u64,
    })
}

// ── Devices ──────────────────────────────────────────────────────────────────

/// List PulseAudio/PipeWire sources (microphones and output monitors).
#[tauri::command]
async fn get_audio_sources() -> Result<Vec<AudioSource>, String> {
    let text = blocking(|| {
        run_tool("pactl", &["list", "sources"], "Could not list audio sources — is pactl installed?")
    })
    .await?;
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
async fn toggle_mic_mute(source: Option<String>) -> Result<bool, String> {
    let source = match source.as_deref() {
        Some("none") => return Err("No microphone is being recorded (Microphone is set to \"No microphone\")".to_string()),
        Some(s) if !s.is_empty() && s != "default" => s.to_string(),
        _ => "@DEFAULT_SOURCE@".to_string(),
    };
    blocking(move || {
        let missing = "Could not run pactl — is it installed?";
        run_tool("pactl", &["set-source-mute", &source, "toggle"], missing)?;
        Ok(run_tool("pactl", &["get-source-mute", &source], missing)?.contains("yes"))
    })
    .await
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
async fn read_image_file(path: String) -> Result<tauri::ipc::Response, String> {
    let data = blocking(move || {
        std::fs::read(expand_home(&path)).map_err(|e| format!("Could not read {}: {}", path, e))
    })
    .await?;
    Ok(tauri::ipc::Response::new(data))
}

/// Body: raw PNG bytes. Header `x-path`: URI-encoded destination path.
/// An empty path writes to the clipboard temp file. Returns the path written.
#[tauri::command]
async fn write_image_file(request: tauri::ipc::Request<'_>) -> Result<String, String> {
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
    let data = data.clone();
    blocking(move || {
        let path_str = path.to_string_lossy().to_string();
        create_parent_dir(&path_str)?;
        std::fs::write(&path, data).map_err(|e| format!("Could not write {}: {}", path.display(), e))?;
        Ok(path_str)
    })
    .await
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
async fn get_disk_space(path: String) -> Result<DiskSpaceInfo, String> {
    disk_space(&path)
}

fn disk_space(path: &str) -> Result<DiskSpaceInfo, String> {
    let mut p = expand_home(path);
    while !p.exists() {
        match p.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => p = parent.to_path_buf(),
            _ => return Err(format!("Path {} does not exist", path)),
        }
    }
    let c_path = std::ffi::CString::new(p.to_string_lossy().as_bytes())
        .map_err(|_| format!("Invalid path: {}", path))?;
    // SAFETY: statvfs only writes into the zeroed struct we pass
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c_path.as_ptr(), &mut st) } != 0 {
        return Err(format!(
            "Could not read disk usage for {}: {}",
            p.display(),
            std::io::Error::last_os_error()
        ));
    }
    let block = st.f_frsize as u64;
    let total = st.f_blocks as u64 * block;
    let free = st.f_bfree as u64 * block;
    Ok(DiskSpaceInfo {
        available_bytes: st.f_bavail as u64 * block,
        total_bytes: total,
        used_bytes: total.saturating_sub(free),
    })
}

// ── Window management ────────────────────────────────────────────────────────

#[tauri::command]
async fn show_main_window(app: AppHandle) -> Result<(), String> {
    show_and_focus(&window(&app, "main")?)
}

/// Show or hide the main window; returns whether it is now visible.
#[tauri::command]
async fn toggle_main_window(app: AppHandle) -> Result<bool, String> {
    let window = window(&app, "main")?;
    if window.is_visible().map_err(|e| e.to_string())? {
        window.hide().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        show_and_focus(&window)?;
        Ok(true)
    }
}

// The recording-controls pill (window label kept for compatibility).
// Placed at the bottom centre of the monitor showing the recording
// (`center_x/center_y`: a point inside the captured area) rather than the
// middle of the whole X screen, which straddles monitors.
#[tauri::command]
async fn show_webcam_overlay(app: AppHandle, center_x: Option<i32>, center_y: Option<i32>) -> Result<(), String> {
    let window = window(&app, "webcam-overlay")?;
    let monitor = blocking(move || Ok(x11::monitor_at(center_x.unwrap_or(0), center_y.unwrap_or(0)))).await?;
    let (mx, my, mw, mh) = match monitor {
        Some(m) => (m.x, m.y, m.width, m.height),
        None => {
            let (w, h) = get_screen_size();
            (0, 0, w, h)
        }
    };
    let win_w: u32 = 400;
    let win_h: u32 = 80;
    let x = mx + (mw.saturating_sub(win_w) / 2) as i32;
    let y = my + (mh.saturating_sub(win_h).saturating_sub(24)) as i32;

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

/// Show the on-screen webcam bubble so it is captured in the recording.
#[tauri::command]
async fn show_webcam_bubble(app: AppHandle, x: i32, y: i32, width: u32, height: u32) -> Result<(), String> {
    let window = window(&app, "webcam-bubble")?;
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

/// Windows the user can record, top-most first, with icons.
#[tauri::command]
async fn get_open_windows() -> Result<Vec<x11::WindowEntry>, String> {
    blocking(x11::list_windows).await
}

/// Connected monitors (primary first).
#[tauri::command]
async fn get_screens() -> Result<Vec<x11::Monitor>, String> {
    blocking(x11::monitors).await
}

// ── Video editor ─────────────────────────────────────────────────────────────

/// What the editor window gets when a video is opened.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EditorVideoPayload {
    #[serde(flatten)]
    info: video::VideoInfo,
    /// Where the <video> element loads the file from (see media_server.rs)
    preview_url: Option<String>,
    /// Why there is no preview URL
    preview_error: Option<String>,
}

/// The video last opened in the editor, so the editor window can pick it up
/// if it (re)loads after `video_editor_opened` was sent.
#[derive(Default)]
struct EditorVideo(Mutex<Option<EditorVideoPayload>>);

/// Open a video in the editor window. Probes it first so problems (missing
/// file, not a video, incomplete recording) are reported before the window
/// opens.
#[tauri::command]
async fn open_video_editor(app: AppHandle, path: String) -> Result<video::VideoInfo, String> {
    static OPENED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let p = path.clone();
    let info = blocking(move || video::probe(&p)).await?;
    let version = OPENED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let (preview_url, preview_error) = match app.state::<Result<media_server::MediaServer, String>>().inner() {
        Ok(server) => (Some(server.serve(Path::new(&info.path), version)), None),
        Err(e) => (None, Some(e.clone())),
    };
    let payload = EditorVideoPayload { info: info.clone(), preview_url, preview_error };
    *app.state::<EditorVideo>().0.lock().unwrap() = Some(payload.clone());
    let window = window(&app, "video-editor")?;
    show_and_focus(&window)?;
    let _ = window.emit("video_editor_opened", &payload);
    Ok(info)
}

// ── Quitting ────────────────────────────────────────────────────────────────

/// When the main window was last asked to confirm quitting and hasn't
/// acknowledged yet.
static QUIT_REQUESTED: Mutex<Option<Instant>> = Mutex::new(None);

/// Tray "Quit" or a window-manager close of the main window: ask the main
/// window to confirm (it knows about recordings, unsaved settings and the
/// editor's work). If its page doesn't respond, asking again within a few
/// seconds quits anyway, so a hung page can't trap the user.
fn request_quit(app: &AppHandle) {
    let mut pending = QUIT_REQUESTED.lock().unwrap();
    if pending.is_some_and(|t| t.elapsed() < Duration::from_secs(5)) {
        drop(pending);
        quit_now(app);
        return;
    }
    *pending = Some(Instant::now());
    let _ = app.emit("quit_requested", ());
}

/// The main window got the request (and will ask the user itself).
#[tauri::command]
fn acknowledge_quit_request() {
    *QUIT_REQUESTED.lock().unwrap() = None;
}

fn quit_now(app: &AppHandle) {
    // Don't leave an orphaned ffmpeg or a partial export behind
    shutdown_recording(app);
    if let Some(state) = app.try_state::<Mutex<video::ExportState>>() {
        video::shutdown(&state);
    }
    app.exit(0);
}

/// Quit after the user confirmed (or there was nothing to lose).
#[tauri::command]
fn quit_app(app: AppHandle) {
    quit_now(&app);
}

/// Whether quitting would lose editor work (reported by the editor window)
#[derive(Default, Clone, Copy, Serialize, Deserialize)]
struct EditorStatus {
    unexported: bool,
    exporting: bool,
}

#[tauri::command]
fn set_video_editor_status(state: State<'_, Mutex<EditorStatus>>, status: EditorStatus) {
    *state.lock().unwrap() = status;
}

#[tauri::command]
fn video_editor_status(state: State<'_, Mutex<EditorStatus>>) -> EditorStatus {
    *state.lock().unwrap()
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    expand_home(&path).exists()
}

#[tauri::command]
fn video_editor_current(state: State<'_, EditorVideo>) -> Option<EditorVideoPayload> {
    state.0.lock().unwrap().clone()
}

/// A file added to one of the editor's tracks (music, video, picture).
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportedMedia {
    #[serde(flatten)]
    info: video::MediaInfo,
    /// Where the preview loads it from (see media_server.rs)
    url: Option<String>,
}

#[tauri::command]
async fn import_media(app: AppHandle, path: String) -> Result<ImportedMedia, String> {
    static IMPORTED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1 << 32);
    let p = path.clone();
    let info = blocking(move || video::probe_media(&p)).await?;
    let version = IMPORTED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let url = app
        .state::<Result<media_server::MediaServer, String>>()
        .inner()
        .as_ref()
        .ok()
        .map(|server| server.share(Path::new(&info.path), version));
    Ok(ImportedMedia { info, url })
}

#[tauri::command]
async fn audio_peaks(path: String, buckets: usize) -> Result<Vec<f32>, String> {
    blocking(move || video::audio_peaks(&path, buckets)).await
}

#[tauri::command]
async fn video_thumbnails(path: String, duration: f64, count: usize) -> Result<Vec<String>, String> {
    blocking(move || video::thumbnails(&path, duration, count, 90)).await
}

#[tauri::command]
async fn video_frame(path: String, time: f64, height: u32) -> Result<String, String> {
    blocking(move || video::frame(&path, time, height.clamp(90, 1080))).await
}

/// Export the kept segments. Progress (0..1) is emitted as
/// `video_export_progress`; the result is the output path.
#[tauri::command]
async fn export_video(app: AppHandle, job: video::ExportJob) -> Result<String, String> {
    let handle = app.clone();
    blocking(move || {
        let state = handle.state::<Mutex<video::ExportState>>();
        let mut last = -1.0;
        video::run_export(&job, &state, |p| {
            // At most ~100 events per export
            if p - last >= 0.01 || p >= 1.0 {
                last = p;
                let _ = handle.emit("video_export_progress", p);
            }
        })
    })
    .await
}

#[tauri::command]
fn cancel_video_export(state: State<'_, Mutex<video::ExportState>>) -> bool {
    video::cancel(&state)
}

// Countdown overlay window management
#[tauri::command]
async fn show_countdown_window(app: AppHandle, seconds: u32) -> Result<(), String> {
    let window = window(&app, "countdown-overlay")?;
    window.maximize().map_err(|e| e.to_string())?;
    show_and_focus(&window)?;
    window.set_always_on_top(true).map_err(|e| e.to_string())?;
    // Signal the countdown window to start
    window
        .emit("start_countdown", seconds)
        .map_err(|e| format!("Could not start the countdown: {}", e))?;
    Ok(())
}

// Open a folder in the system file manager (created if missing)
#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    let dir = expand_home(&path);
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Could not create folder {}: {}", dir.display(), e))?;
    xdg_open(&dir).map_err(|e| format!("Could not open the file manager (xdg-open): {}", e))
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

// ── System tray ──────────────────────────────────────────────────────────────
//
// Always-available controls, most importantly while recording (the main
// window is hidden then). Actions other than Quit are forwarded to the main
// window as `tray_action` so they behave exactly like the global shortcuts.

struct Tray {
    icon: tauri::tray::TrayIcon,
    status: MenuItem<tauri::Wry>,
    start_stop: MenuItem<tauri::Wry>,
    pause_resume: MenuItem<tauri::Wry>,
}

fn setup_tray(app: &AppHandle) -> tauri::Result<Tray> {
    let status = MenuItem::with_id(app, "status", "Ready", false, None::<&str>)?;
    let start_stop = MenuItem::with_id(app, "startStop", "Start Recording", true, None::<&str>)?;
    let pause_resume = MenuItem::with_id(app, "pauseResume", "Pause", false, None::<&str>)?;
    let screenshot = MenuItem::with_id(app, "screenshot", "Take Screenshot", true, None::<&str>)?;
    let show_hide = MenuItem::with_id(app, "showHide", "Show / Hide Window", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &PredefinedMenuItem::separator(app)?,
            &start_stop,
            &pause_resume,
            &screenshot,
            &show_hide,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    let mut builder = tauri::tray::TrayIconBuilder::with_id("main")
        .menu(&menu)
        .tooltip("Linux Capture")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => request_quit(app),
            action => {
                let _ = app.emit("tray_action", action);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let icon = builder.build(app)?;
    Ok(Tray { icon, status, start_stop, pause_resume })
}

/// Reflect the recording state in the tray menu and tooltip.
fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.try_state::<Tray>() else { return };
    let state = app.state::<Mutex<RecordingState>>();
    let Ok(guard) = state.lock() else { return };
    let (status, tooltip) = if guard.stopping {
        ("Saving recording…".to_string(), "Linux Capture — saving recording")
    } else if guard.paused_at.is_some() {
        ("Recording paused".to_string(), "Linux Capture — recording paused")
    } else if guard.is_recording() {
        ("● Recording".to_string(), "Linux Capture — recording")
    } else {
        ("Ready".to_string(), "Linux Capture")
    };
    let recording = guard.is_recording();
    let paused = guard.paused_at.is_some();
    let busy = guard.busy;
    drop(guard);

    let _ = tray.status.set_text(status);
    let _ = tray.start_stop.set_text(if recording { "Stop Recording" } else { "Start Recording" });
    let _ = tray.start_stop.set_enabled(!busy);
    let _ = tray.pause_resume.set_text(if paused { "Resume" } else { "Pause" });
    let _ = tray.pause_resume.set_enabled(recording && !busy);
    let _ = tray.icon.set_tooltip(Some(tooltip));
}

/// Stop any running recording and keep what was captured (used when the
/// app quits, so ffmpeg is never orphaned and no hidden parts are left).
fn shutdown_recording(app: &AppHandle) {
    let Some(state) = app.try_state::<Mutex<RecordingState>>() else { return };
    let Ok(mut guard) = state.lock() else { return };
    let mut taken = std::mem::take(&mut *guard);
    drop(guard);
    if let Some(child) = taken.process.take() {
        finish_segment_blocking(child);
    }
    if let Some(session) = &taken.session {
        release_window(session);
        let _ = join_segments(&taken.segments, &taken.output_path);
    }
}

// ── External triggers (CLI args / second instance) ───────────────────────────
//
// The desktop Print Screen keybinding installed by the .deb/.rpm launches
// `linux-capture --screenshot`. A trigger can arrive before the webview has
// loaded (fresh launch) or while it runs (single-instance forward), so it is
// queued here; the frontend picks it up via `consume_external_trigger` and
// also reacts to the `external_trigger` event for late arrivals.
#[derive(Default)]
struct ExternalTrigger(Mutex<Option<String>>);

fn queue_external_trigger(trigger: &str, app: &AppHandle) {
    if let Some(state) = app.try_state::<ExternalTrigger>() {
        if let Ok(mut pending) = state.0.lock() {
            *pending = Some(trigger.to_string());
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("external_trigger", trigger);
    }
}

#[tauri::command]
fn consume_external_trigger(state: State<'_, ExternalTrigger>) -> Option<String> {
    state.0.lock().ok().and_then(|mut pending| pending.take())
}

/// Trigger named by a CLI argument, e.g. `--screenshot`.
fn cli_trigger(arg: &str) -> Option<&'static str> {
    match arg {
        "--screenshot" => Some("screenshot"),
        _ => None,
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // A keybinding press while the app already runs forwards to the
        // running instance instead of starting a second one.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(trigger) = argv.iter().find_map(|a| cli_trigger(a)) {
                queue_external_trigger(trigger, app);
            }
        }))
        .setup(|app| {
            app.manage(ExternalTrigger::default());
            // Fresh launch from the Print Screen keybinding: queue it for the
            // frontend (the webview may not have finished loading yet).
            if let Some(trigger) = std::env::args().skip(1).find_map(|a| cli_trigger(&a)) {
                queue_external_trigger(trigger, app.handle());
            }
            app.manage(Mutex::new(RecordingState::default()));
            #[cfg(target_os = "linux")]
            for window in app.webview_windows().values() {
                allow_camera_and_microphone(window);
            }
            app.manage(Mutex::new(video::ExportState::default()));
            app.manage(EditorVideo::default());
            app.manage(Mutex::new(EditorStatus::default()));
            app.manage(media_server::MediaServer::start());
            // The tray needs libayatana-appindicator at runtime; without it
            // the app still works (windows + shortcuts), just without a tray.
            let handle = app.handle().clone();
            match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| setup_tray(&handle))) {
                Ok(Ok(tray)) => {
                    app.manage(tray);
                }
                Ok(Err(e)) => eprintln!("System tray unavailable: {}", e),
                Err(_) => eprintln!("System tray unavailable: appindicator library not found"),
            }
            Ok(())
        })
        // Closing the main window quits the app; the hidden helper windows
        // (overlays, editor, selector) would otherwise keep it running invisibly.
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    // Alt+F4 / the window manager's close: confirm first
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        request_quit(window.app_handle());
                    }
                    tauri::WindowEvent::Destroyed => quit_now(window.app_handle()),
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            consume_external_trigger,
            take_screenshot,
            take_screenshot_region,
            take_screenshot_window,
            copy_image_to_clipboard,
            resolve_output_path,
            move_file,
            show_region_selector,
            show_screenshot_editor,
            hide_window,
            start_recording,
            stop_recording,
            pause_recording,
            resume_recording,
            get_recording_status,
            get_audio_sources,
            toggle_mic_mute,
            read_image_file,
            write_image_file,
            get_open_windows,
            get_screens,
            load_settings,
            save_settings,
            get_disk_space,
            show_main_window,
            toggle_main_window,
            show_webcam_overlay,
            show_webcam_bubble,
            show_countdown_window,
            open_folder,
            open_video_editor,
            import_media,
            audio_peaks,
            list_cameras,
            copy_text_to_clipboard,
            open_file,
            video_editor_current,
            file_exists,
            set_video_editor_status,
            video_editor_status,
            acknowledge_quit_request,
            quit_app,
            video_thumbnails,
            video_frame,
            export_video,
            cancel_video_export,
            ensure_directories,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_one_entry_per_camera_from_sysfs() {
        let root = std::env::temp_dir().join(format!("lc-v4l-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (sys, dev) = (root.join("sys"), root.join("dev"));
        std::fs::create_dir_all(&dev).unwrap();
        // Built-in camera: capture node video0 plus metadata node video1; USB webcam on video2
        for (node, name, index) in [("video0", "Integrated Camera", "0"), ("video1", "Integrated Camera", "1"), ("video2", "USB Webcam C270", "0")] {
            std::fs::create_dir_all(sys.join(node)).unwrap();
            std::fs::write(sys.join(node).join("name"), format!("{}\n", name)).unwrap();
            std::fs::write(sys.join(node).join("index"), index).unwrap();
        }
        std::fs::write(dev.join("video0"), "").unwrap(); // video2 has no device file: not accessible
        std::fs::create_dir_all(sys.join("v4l-subdev0")).unwrap();
        let cameras = system_cameras(&sys, &dev);
        assert_eq!(cameras.iter().map(|c| (c.name.as_str(), c.accessible)).collect::<Vec<_>>(), vec![("Integrated Camera", true), ("USB Webcam C270", false)]);
        assert!(system_cameras(&root.join("missing"), &dev).is_empty());
        std::fs::remove_dir_all(&root).ok();
    }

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

    /// Records two short segments with a gap between them (as pause/resume
    /// does) and checks the joined file contains only the recorded time.
    #[test]
    fn paused_time_is_not_in_the_joined_recording() {
        if Command::new("ffmpeg").arg("-version").output().is_err() {
            eprintln!("ffmpeg not installed; skipping");
            return;
        }
        let dir = std::env::temp_dir().join(format!("lc-seg-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("rec 'quoted'.mp4").to_string_lossy().to_string();
        let segs: Vec<PathBuf> = (0..2).map(|i| segment_path(&out, i)).collect();
        for seg in &segs {
            let status = Command::new("ffmpeg")
                .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=30:duration=1",
                       "-c:v", "libx264", "-pix_fmt", "yuv420p"])
                .arg(seg)
                .status()
                .unwrap();
            assert!(status.success());
            std::thread::sleep(Duration::from_millis(300)); // the "pause"
        }
        join_segments(&segs, &out).unwrap();
        let probe = Command::new("ffprobe")
            .args(["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", &out])
            .output()
            .unwrap();
        let secs: f64 = String::from_utf8_lossy(&probe.stdout).trim().parse().unwrap();
        assert!((secs - 2.0).abs() < 0.2, "joined duration was {}", secs);
        assert!(segs.iter().all(|s| !s.exists()), "segment files should be removed");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn state_with(cmd: &str) -> RecordingState {
        RecordingState {
            session: Some(CaptureSession { x: 0, y: 0, width: 1, height: 1, settings: Settings::default(), window_id: None, kept_above: false }),
            process: Some(Command::new("sh").args(["-c", cmd]).spawn().unwrap()),
            ..Default::default()
        }
    }

    #[test]
    fn watchdog_detects_ffmpeg_exiting_on_its_own() {
        let mut running = state_with("sleep 5");
        assert!(take_if_crashed(&mut running).is_none());
        running.process.as_mut().unwrap().kill().unwrap();
        running.process.as_mut().unwrap().wait().unwrap();

        let mut crashed = state_with("exit 3");
        std::thread::sleep(Duration::from_millis(200));
        let (taken, status) = take_if_crashed(&mut crashed).expect("exit should be detected");
        assert_eq!(status.code(), Some(3));
        assert!(taken.is_recording());
        assert!(!crashed.is_recording() && crashed.stopping, "state is left marked as stopping");

        // Exits during a pause/resume/stop transition are not crashes
        let mut busy = state_with("exit 0");
        busy.busy = true;
        std::thread::sleep(Duration::from_millis(200));
        assert!(take_if_crashed(&mut busy).is_none());
    }

    #[test]
    fn disk_guard_warns_then_stops_before_the_disk_is_full() {
        let mb = 1024 * 1024;
        assert_eq!(disk_action(10_000 * mb, 500 * mb), DiskAction::Ok);
        assert_eq!(disk_action(400 * mb, 500 * mb), DiskAction::Warn);
        assert_eq!(disk_action(100 * mb, 500 * mb), DiskAction::Stop);
        // A warning threshold below the stop floor still stops at the floor
        assert_eq!(disk_action(100 * mb, 50 * mb), DiskAction::Stop);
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
