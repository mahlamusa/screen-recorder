#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

// Recording state
struct RecordingState {
    is_recording: bool,
    is_paused: bool,
    process: Option<std::process::Child>,
    output_path: String,
}

// Video editor state
struct VideoEditorState {
    current_path: String,
}

// Ffprobe output structures for JSON parsing
#[derive(Debug, Deserialize)]
struct FfprobeOutput {
    streams: Vec<FfprobeStream>,
    format: FfprobeFormat,
}

#[derive(Debug, Deserialize)]
struct FfprobeStream {
    codec_type: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    r_frame_rate: Option<String>,
    duration: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FfprobeFormat {
    duration: Option<String>,
}

// Video info returned to frontend
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoInfo {
    path: String,
    duration: f64,
    width: u32,
    height: u32,
    fps: f64,
    has_audio: bool,
}

// Title overlay to be burned in during export
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TitleOverlay {
    text: String,
    start_time: f64,
    end_time: f64,
    font_size: u32,
    font_color: String,
    position_x: String,
    position_y: String,
}

// Export configuration — frontend resolves the preset to concrete codec/bitrate values
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportConfig {
    input_path: String,
    output_path: String,
    video_codec: String,
    video_profile: Option<String>,
    video_bitrate: Option<String>,
    fps: Option<u32>,
    audio_codec: String,
    audio_bitrate: Option<String>,
    scale_filter: Option<String>,
    start_time: Option<f64>,
    end_time: Option<f64>,
    title_clips: Option<Vec<TitleOverlay>>,
}

// Export progress event payload
#[derive(Debug, Clone, Serialize)]
struct ExportProgress {
    percent: f64,
    current_time: f64,
    total_time: f64,
}

/// Parse a fractional frame-rate string like "30/1" or "2997/100" into f64.
fn parse_fps(r: &str) -> f64 {
    let parts: Vec<&str> = r.split('/').collect();
    if parts.len() == 2 {
        let num: f64 = parts[0].parse().unwrap_or(30.0);
        let den: f64 = parts[1].parse().unwrap_or(1.0);
        if den != 0.0 { num / den } else { 30.0 }
    } else {
        r.parse().unwrap_or(30.0)
    }
}

// Settings structure
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Settings {
    video: VideoSettings,
    audio: AudioSettings,
    storage: StorageSettings,
    shortcuts: ShortcutSettings,
    recording: RecordingSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VideoSettings {
    resolution: String,
    fps: u32,
    bitrate: u32,
    format: String,
    encoder: String,
    smart_optimize: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AudioSettings {
    system_source: String,
    mic_source: String,
    mic_gain: u32,
    output_format: String,
    mute_system_audio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StorageSettings {
    save_path: String,
    auto_save: bool,
    naming_pattern: String,
    disk_warning_mb: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ShortcutSettings {
    start_stop: String,
    pause_resume: String,
    screenshot: String,
    toggle_webcam: String,
    mute_mic: String,
    show_hide: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RecordingSettings {
    countdown_timer: String,
    show_cursor: String,
}

// Recording config passed from frontend (camelCase from JS → snake_case via serde)
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordingConfig {
    // 0 means auto-detect from display
    width: u32,
    height: u32,
    fps: u32,
    output_path: String,
    audio_enabled: bool,
    // Optional capture region offset (top-left corner of the captured area)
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

// Device info
#[derive(Debug, Clone, Serialize)]
struct DeviceInfo {
    id: String,
    name: String,
    kind: String,
}

// Disk space info
#[derive(Debug, Clone, Serialize)]
struct DiskSpaceInfo {
    available_bytes: u64,
    total_bytes: u64,
    used_bytes: u64,
}

/// Detect screen resolution from xdpyinfo, falling back to 1920x1080.
fn get_screen_size() -> (u32, u32) {
    if let Ok(out) = std::process::Command::new("xdpyinfo").output() {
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

// Screenshot command
#[tauri::command]
async fn take_screenshot(output_path: String) -> Result<String, String> {
    if let Some(parent) = std::path::Path::new(&output_path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let display = std::env::var("DISPLAY").unwrap_or_else(|_| ":0".to_string());
    let (width, height) = get_screen_size();

    let status = std::process::Command::new("ffmpeg")
        .args([
            "-y",
            "-f", "x11grab",
            "-s", &format!("{}x{}", width, height),
            "-i", &display,
            "-vframes", "1",
            &output_path,
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("Failed to take screenshot: {}. Make sure ffmpeg is installed.", e))?;

    if status.success() {
        Ok(output_path)
    } else {
        Err("Screenshot capture failed".to_string())
    }
}

// Screenshot a specific region
#[tauri::command]
async fn take_screenshot_region(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    output_path: String,
) -> Result<String, String> {
    if let Some(parent) = std::path::Path::new(&output_path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let display = std::env::var("DISPLAY").unwrap_or_else(|_| ":0".to_string());

    let status = std::process::Command::new("ffmpeg")
        .args([
            "-y",
            "-f", "x11grab",
            "-s", &format!("{}x{}", width, height),
            "-i", &format!("{}+{},{}", display, x, y),
            "-vframes", "1",
            &output_path,
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("Failed to take screenshot: {}. Make sure ffmpeg is installed.", e))?;

    if status.success() {
        Ok(output_path)
    } else {
        Err("Region screenshot capture failed".to_string())
    }
}

// Copy an image file to the clipboard using xclip or wl-clipboard
#[tauri::command]
fn copy_image_to_clipboard(path: String) -> Result<(), String> {
    // Try wl-clipboard (Wayland) first, fall back to xclip (X11).
    // Each branch opens the file independently so only one file descriptor is
    // live at a time; the wl-copy branch returns early on success and never
    // reaches the xclip block.

    if std::env::var("WAYLAND_DISPLAY").is_ok() {
        let file = std::fs::File::open(&path)
            .map_err(|e| format!("Failed to open image for clipboard: {}", e))?;
        let status = std::process::Command::new("wl-copy")
            .args(["--type", "image/png"])
            .stdin(std::process::Stdio::from(file))
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        if let Ok(s) = status {
            if s.success() {
                return Ok(());
            }
        }
        // wl-copy failed – fall through to the xclip fallback below
    }

    // X11 fallback (or Wayland with wl-copy unavailable): use xclip.
    // This block is only reached when wl-copy was not attempted or it failed.
    let file = std::fs::File::open(&path)
        .map_err(|e| format!("Failed to open image for clipboard: {}", e))?;
    let status = std::process::Command::new("xclip")
        .args(["-selection", "clipboard", "-t", "image/png"])
        .stdin(std::process::Stdio::from(file))
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("Failed to copy to clipboard: {}", e))?;

    if status.success() {
        Ok(())
    } else {
        Err("Failed to copy image to clipboard. Install xclip or wl-clipboard.".to_string())
    }
}

// Region selector window
#[tauri::command]
async fn show_region_selector(
    app: AppHandle,
    screen_x: Option<i32>,
    screen_y: Option<i32>,
    screen_width: Option<u32>,
    screen_height: Option<u32>,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("region-selector") {
        // If a specific monitor was chosen, move/size the window to cover it exactly.
        // Otherwise fall back to maximising on the primary display.
        if let (Some(x), Some(y), Some(w), Some(h)) =
            (screen_x, screen_y, screen_width, screen_height)
        {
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
    } else {
        return Err("Region selector window not found".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn hide_region_selector(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("region-selector") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Screenshot editor window
#[tauri::command]
async fn show_screenshot_editor(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("screenshot-editor") {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        let _ = window.emit("screenshot_editor_opened", ());
    } else {
        return Err("Screenshot editor window not found".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn hide_screenshot_editor(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("screenshot-editor") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Recording commands
#[tauri::command]
async fn start_recording(
    config: RecordingConfig,
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<String, String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;

    if guard.is_recording {
        return Err("Already recording".to_string());
    }

    // Ensure the output directory exists
    if let Some(parent) = std::path::Path::new(&config.output_path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create output directory: {}", e))?;
    }

    let display = std::env::var("DISPLAY").unwrap_or_else(|_| ":0".to_string());

    let (width, height) = if config.width == 0 || config.height == 0 {
        get_screen_size()
    } else {
        (config.width, config.height)
    };

    // Build the x11grab input string with optional offset
    let x_offset = config.capture_x.unwrap_or(0).max(0);
    let y_offset = config.capture_y.unwrap_or(0).max(0);
    let x11_input = format!("{}+{},{}", display, x_offset, y_offset);

    // Build the ffmpeg argument list
    let mut args: Vec<String> = vec![
        "-y".into(),
        // Video: x11grab
        "-f".into(), "x11grab".into(),
        "-r".into(), config.fps.to_string(),
        "-s".into(), format!("{}x{}", width, height),
        "-i".into(), x11_input,
    ];

    // Audio: PulseAudio/PipeWire default source
    if config.audio_enabled {
        args.extend([
            "-f".into(), "pulse".into(),
            "-i".into(), "default".into(),
        ]);
    }

    // Encoding
    args.extend([
        "-c:v".into(), "libx264".into(),
        "-preset".into(), "ultrafast".into(),
        "-crf".into(), "23".into(),
    ]);

    if config.audio_enabled {
        args.extend(["-c:a".into(), "aac".into()]);
    }

    args.push(config.output_path.clone());

    let child = std::process::Command::new("ffmpeg")
        .args(&args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| {
            format!(
                "Failed to start FFmpeg: {}. Make sure ffmpeg is installed (sudo apt install ffmpeg).",
                e
            )
        })?;

    guard.output_path = config.output_path.clone();
    guard.process = Some(child);
    guard.is_recording = true;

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
            return Err("Not recording".to_string());
        }

        guard.is_recording = false;
        guard.is_paused = false;
        (guard.process.take(), guard.output_path.clone())
    };

    if let Some(mut child) = child {
        let pid = child.id();
        // SIGTERM → FFmpeg writes file trailers and exits cleanly
        let _ = std::process::Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .status();
        // Wait for the process in a thread-pool thread so we don't block the async executor
        tauri::async_runtime::spawn_blocking(move || {
            let _ = child.wait();
        })
        .await
        .ok();
    }

    let _ = app.emit("recording_stopped", &output_path);
    Ok(output_path)
}

#[tauri::command]
async fn pause_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;

    if !guard.is_recording {
        return Err("Not recording".to_string());
    }

    if let Some(child) = &guard.process {
        // SIGSTOP suspends the process
        let _ = std::process::Command::new("kill")
            .args(["-STOP", &child.id().to_string()])
            .status();
    }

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
        return Err("Not recording".to_string());
    }

    if let Some(child) = &guard.process {
        // SIGCONT resumes a stopped process
        let _ = std::process::Command::new("kill")
            .args(["-CONT", &child.id().to_string()])
            .status();
    }

    guard.is_paused = false;
    let _ = app.emit("recording_resumed", ());
    Ok(())
}

#[tauri::command]
fn get_video_devices() -> Vec<DeviceInfo> {
    vec![
        DeviceInfo {
            id: "video0".to_string(),
            name: "Integrated Webcam".to_string(),
            kind: "videoinput".to_string(),
        },
        DeviceInfo {
            id: "video1".to_string(),
            name: "USB Camera".to_string(),
            kind: "videoinput".to_string(),
        },
    ]
}

#[tauri::command]
fn get_audio_devices() -> Vec<DeviceInfo> {
    vec![
        DeviceInfo {
            id: "audio0".to_string(),
            name: "Built-in Microphone".to_string(),
            kind: "audioinput".to_string(),
        },
        DeviceInfo {
            id: "audio1".to_string(),
            name: "USB Microphone".to_string(),
            kind: "audioinput".to_string(),
        },
    ]
}

#[tauri::command]
fn load_settings() -> Result<Settings, String> {
    Ok(Settings {
        video: VideoSettings {
            resolution: "1920x1080".to_string(),
            fps: 30,
            bitrate: 25,
            format: "mp4".to_string(),
            encoder: "libx264".to_string(),
            smart_optimize: true,
        },
        audio: AudioSettings {
            system_source: "default".to_string(),
            mic_source: "default".to_string(),
            mic_gain: 50,
            output_format: "aac".to_string(),
            mute_system_audio: false,
        },
        storage: StorageSettings {
            save_path: "~/Videos/Captures".to_string(),
            auto_save: true,
            naming_pattern: "Cap_{date}_{time}_{n}".to_string(),
            disk_warning_mb: 500,
        },
        shortcuts: ShortcutSettings {
            start_stop: "Ctrl+Alt+R".to_string(),
            pause_resume: "Ctrl+Alt+P".to_string(),
            screenshot: "PrintScreen".to_string(),
            toggle_webcam: "Ctrl+Alt+W".to_string(),
            mute_mic: "Ctrl+Alt+M".to_string(),
            show_hide: "Ctrl+Alt+H".to_string(),
        },
        recording: RecordingSettings {
            countdown_timer: "Off".to_string(),
            show_cursor: "Always".to_string(),
        },
    })
}

#[tauri::command]
fn save_settings(_settings: Settings) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
fn get_disk_space(_path: &str) -> Result<DiskSpaceInfo, String> {
    Ok(DiskSpaceInfo {
        available_bytes: 256 * 1024 * 1024 * 1024,
        total_bytes: 512 * 1024 * 1024 * 1024,
        used_bytes: 256 * 1024 * 1024 * 1024,
    })
}

// Window management commands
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
        window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn show_webcam_overlay(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("webcam-overlay") {
        // Position the bar at bottom-center of the screen
        let (screen_w, screen_h) = get_screen_size();
        let win_w: u32 = 400;
        let win_h: u32 = 80;
        let x = (screen_w.saturating_sub(win_w) / 2) as i32;
        let y = (screen_h.saturating_sub(win_h).saturating_sub(24)) as i32;

        window.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: win_w, height: win_h }))
            .map_err(|e| e.to_string())?;
        window.set_position(tauri::Position::Physical(tauri::PhysicalPosition { x, y }))
            .map_err(|e| e.to_string())?;
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
        window.show().map_err(|e| e.to_string())?;
    } else {
        return Err("Webcam overlay window not found".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn hide_webcam_overlay(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("webcam-overlay") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn hide_and_show_overlay(app: AppHandle) -> Result<(), String> {
    if let Some(main_window) = app.get_webview_window("main") {
        main_window.hide().map_err(|e| e.to_string())?;
    }
    if let Some(overlay_window) = app.get_webview_window("webcam-overlay") {
        overlay_window.show().map_err(|e| e.to_string())?;
        overlay_window.set_always_on_top(true).map_err(|e| e.to_string())?;
    }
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
fn get_open_windows() -> Vec<WindowInfo> {
    let output = match std::process::Command::new("wmctrl").args(["-l", "-G"]).output() {
        Ok(o) => o,
        Err(_) => return vec![],
    };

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

    windows
}

// List connected monitors using xrandr
#[tauri::command]
fn get_screens() -> Vec<ScreenInfo> {
    let output = match std::process::Command::new("xrandr").args(["--query"]).output() {
        Ok(o) => o,
        Err(_) => return vec![],
    };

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

    screens
}

// Countdown overlay window management
#[tauri::command]
async fn show_countdown_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("countdown-overlay") {
        window.maximize().map_err(|e| e.to_string())?;
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
        // Signal the countdown window to start
        let _ = window.emit("start_countdown", ());
    } else {
        return Err("Countdown overlay window not found".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn hide_countdown_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("countdown-overlay") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Open a folder in the system file manager
#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(&path)
        .spawn()
        .map_err(|e| format!("Failed to open folder: {}", e))?;
    Ok(())
}

// ── Path allow-list helper ────────────────────────────────────────────────────
//
// Returns `true` only if `path` resolves to a location inside one of the
// directories that this application is permitted to access:
//   • $HOME/Videos  — recordings and exports
//   • $HOME/.cache  — generic cache
//   • /tmp/linuxcapture  — thumbnail cache (matches the fs capability scope)
//
// For paths that already exist on disk the filesystem's canonical form is used
// so that symlink traversal attacks are blocked.  For paths that do not yet
// exist (e.g. an export output file that will be created by FFmpeg) `..`
// components are collapsed manually without following symlinks.
fn is_allowed_path(path: &str) -> bool {
    let p = std::path::Path::new(path);

    // Compute a normalised absolute path, resolving symlinks when possible.
    let normalised = if p.exists() {
        match p.canonicalize() {
            Ok(c) => c,
            Err(_) => return false,
        }
    } else {
        // Manually collapse `..` / `.` components so a path like
        // /tmp/linuxcapture/../../etc/passwd is rejected.
        let mut resolved = std::path::PathBuf::new();
        for component in p.components() {
            match component {
                // Keep the root anchor first so the path stays absolute.
                std::path::Component::RootDir => resolved.push(component),
                std::path::Component::ParentDir => { resolved.pop(); }
                std::path::Component::CurDir => {}
                c => resolved.push(c),
            }
        }
        resolved
    };

    let home = match std::env::var("HOME") {
        Ok(h) => std::path::PathBuf::from(h),
        Err(_) => return false,
    };

    let allowed_dirs = [
        home.join("Videos"),
        home.join(".cache"),
        std::path::PathBuf::from("/tmp/linuxcapture"),
    ];

    allowed_dirs.iter().any(|allowed| normalised.starts_with(allowed))
}

// Open a file with the default application (xdg-open)
#[tauri::command]
fn open_file(path: String) -> Result<(), String> {
    if !is_allowed_path(&path) {
        return Err(format!(
            "Access denied: '{}' is outside the allowed directories.",
            path
        ));
    }
    std::process::Command::new("xdg-open")
        .arg(&path)
        .spawn()
        .map_err(|e| format!(
            "Failed to open file: {}. Make sure xdg-open is available (install xdg-utils).",
            e
        ))?;
    Ok(())
}

// Copy arbitrary text to the system clipboard (X11 / Wayland)
#[tauri::command]
fn copy_text_to_clipboard(text: String) -> Result<(), String> {
    use std::io::Write;

    // On Wayland, try wl-copy first (from wl-clipboard package)
    if std::env::var("WAYLAND_DISPLAY").is_ok() {
        let mut child = std::process::Command::new("wl-copy")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .ok();
        if let Some(ref mut c) = child {
            if let Some(stdin) = c.stdin.as_mut() {
                let _ = stdin.write_all(text.as_bytes());
            }
            if let Ok(status) = c.wait() {
                if status.success() {
                    return Ok(());
                }
            }
        }
    }

    // Universal fallback: xclip works on both X11 and XWayland.
    // Also used when wl-copy is unavailable on Wayland.
    let mut child = std::process::Command::new("xclip")
        .args(["-selection", "clipboard"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to copy to clipboard: {}. Install xclip or wl-clipboard.", e))?;
    if let Some(stdin) = child.stdin.as_mut() {
        let _ = stdin.write_all(text.as_bytes());
    }
    child.wait().map_err(|e| e.to_string())?;
    Ok(())
}

// Video editor window management
#[tauri::command]
async fn show_video_editor(
    app: AppHandle,
    video_path: String,
    state: State<'_, Mutex<VideoEditorState>>,
) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.current_path = video_path.clone();
    }
    if let Some(window) = app.get_webview_window("video-editor") {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        let _ = window.emit("video_editor_opened", &video_path);
    } else {
        return Err("Video editor window not found".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn hide_video_editor(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("video-editor") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn get_video_editor_path(
    state: State<'_, Mutex<VideoEditorState>>,
) -> Result<String, String> {
    let guard = state.lock().map_err(|e| e.to_string())?;
    Ok(guard.current_path.clone())
}

// Get video metadata using ffprobe
#[tauri::command]
async fn get_video_info(path: String) -> Result<VideoInfo, String> {
    if !is_allowed_path(&path) {
        return Err(format!(
            "Access denied: '{}' is outside the allowed directories.",
            path
        ));
    }

    // Run ffprobe on a blocking thread so we don't stall the Tauri async executor.
    let path_clone = path.clone();
    let output = tauri::async_runtime::spawn_blocking(move || {
        std::process::Command::new("ffprobe")
            .args([
                "-v", "quiet",
                "-print_format", "json",
                "-show_streams",
                "-show_format",
                &path_clone,
            ])
            .output()
    })
    .await
    .map_err(|e| format!("Failed to spawn ffprobe thread: {}", e))?
    .map_err(|e| format!("Failed to run ffprobe: {}. Make sure ffmpeg is installed.", e))?;

    if !output.status.success() {
        return Err(format!(
            "ffprobe failed to read '{}'. Check that the file exists and ffmpeg is installed.",
            path
        ));
    }

    let json_str = String::from_utf8_lossy(&output.stdout);
    let probe: FfprobeOutput = serde_json::from_str(&json_str)
        .map_err(|e| format!("Failed to parse ffprobe output: {}", e))?;

    let mut width = 1920u32;
    let mut height = 1080u32;
    let mut fps = 30.0f64;
    let mut duration = 0.0f64;
    let mut has_audio = false;

    for stream in &probe.streams {
        match stream.codec_type.as_deref() {
            Some("video") => {
                if let Some(w) = stream.width { width = w; }
                if let Some(h) = stream.height { height = h; }
                if let Some(r) = &stream.r_frame_rate { fps = parse_fps(r); }
                if let Some(d) = &stream.duration {
                    if let Ok(v) = d.parse::<f64>() { duration = v; }
                }
            }
            Some("audio") => { has_audio = true; }
            _ => {}
        }
    }

    // Fall back to container duration if the video stream didn't report one
    if duration == 0.0 {
        if let Some(d) = &probe.format.duration {
            if let Ok(v) = d.parse::<f64>() { duration = v; }
        }
    }

    Ok(VideoInfo { path, duration, width, height, fps, has_audio })
}

// Extract the first frame of a video as a JPEG thumbnail
#[tauri::command]
async fn get_video_thumbnail(
    input_path: String,
    output_path: String,
) -> Result<String, String> {
    if !is_allowed_path(&input_path) {
        return Err(format!(
            "Access denied: '{}' is outside the allowed directories.",
            input_path
        ));
    }
    if !is_allowed_path(&output_path) {
        return Err(format!(
            "Access denied: '{}' is outside the allowed directories.",
            output_path
        ));
    }

    if let Some(parent) = std::path::Path::new(&output_path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let status = std::process::Command::new("ffmpeg")
        .args([
            "-y",
            "-i", &input_path,
            "-vframes", "1",
            "-q:v", "2",
            &output_path,
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("Failed to extract thumbnail: {}", e))?;

    if status.success() {
        Ok(output_path)
    } else {
        Err("Failed to extract video thumbnail".to_string())
    }
}

// Export a video to a delivery format using FFmpeg
#[tauri::command]
async fn export_video(
    config: ExportConfig,
    app: AppHandle,
) -> Result<String, String> {
    // Validate both input and output paths before touching the filesystem.
    if !is_allowed_path(&config.input_path) {
        return Err(format!(
            "Access denied: '{}' is outside the allowed directories.",
            config.input_path
        ));
    }
    if !is_allowed_path(&config.output_path) {
        return Err(format!(
            "Access denied: '{}' is outside the allowed directories.",
            config.output_path
        ));
    }

    // Ensure the output directory exists
    if let Some(parent) = std::path::Path::new(&config.output_path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let _ = app.emit("export_progress", ExportProgress {
        percent: 0.0, current_time: 0.0, total_time: 0.0,
    });

    let mut args: Vec<String> = vec!["-y".into()];

    // Trim: seek before -i for fast seeking
    if let Some(start) = config.start_time {
        args.extend(["-ss".into(), start.to_string()]);
    }

    args.extend(["-i".into(), config.input_path.clone()]);

    // Trim: duration (end - start)
    if let Some(end) = config.end_time {
        let effective_start = config.start_time.unwrap_or(0.0);
        args.extend(["-t".into(), (end - effective_start).to_string()]);
    }

    // Build video filter chain
    let mut vf_parts: Vec<String> = vec![];

    if let Some(ref scale) = config.scale_filter {
        if !scale.is_empty() {
            vf_parts.push(scale.clone());
        }
    }

    // Burn in title overlays via drawtext
    if let Some(ref titles) = config.title_clips {
        for tc in titles {
            if tc.text.is_empty() { continue; }
            // FFmpeg's drawtext filter uses single-quote string delimiters, so any
            // single quote in the text must be escaped as '\'' (end the string,
            // insert an escaped quote, then reopen the string).  Backslashes need
            // doubling, colons must be preceded by a backslash (option separator),
            // percent signs must be doubled (%% to avoid FFmpeg's format specifiers
            // such as %{pts}), and semicolons must be escaped (\;) because they act
            // as filter chain separators.
            //
            // Order is intentional: user-supplied backslashes are doubled FIRST
            // so that the escape backslashes added by subsequent steps are not
            // re-doubled.  The `\` characters introduced by `\:`, `\;`, etc. are
            // new escape markers, not user data, so they must not be doubled again.
            let escaped = tc.text
                .replace('\\', "\\\\")
                .replace('\'', "'\\\\''")
                .replace(':', "\\:")
                .replace('%', "%%")
                .replace(';', "\\;");
            let color = tc.font_color.trim_start_matches('#');
            let filter = format!(
                "drawtext=text='{}':x={}:y={}:fontsize={}:fontcolor=0x{}FF:enable='between(t\\,{:.3}\\,{:.3})'",
                escaped,
                tc.position_x,
                tc.position_y,
                tc.font_size,
                color,
                tc.start_time,
                tc.end_time,
            );
            vf_parts.push(filter);
        }
    }

    if !vf_parts.is_empty() {
        args.extend(["-vf".into(), vf_parts.join(",")]);
    }

    // Video codec
    args.extend(["-c:v".into(), config.video_codec.clone()]);
    if let Some(ref profile) = config.video_profile {
        if !profile.is_empty() {
            args.extend(["-profile:v".into(), profile.clone()]);
        }
    }
    if let Some(ref vb) = config.video_bitrate {
        if !vb.is_empty() {
            args.extend(["-b:v".into(), vb.clone()]);
        }
    }
    if let Some(fps) = config.fps {
        args.extend(["-r".into(), fps.to_string()]);
    }

    // Audio codec
    args.extend(["-c:a".into(), config.audio_codec.clone()]);
    if let Some(ref ab) = config.audio_bitrate {
        if !ab.is_empty() {
            args.extend(["-b:a".into(), ab.clone()]);
        }
    }

    args.push(config.output_path.clone());

    // Run FFmpeg in a blocking thread-pool thread so we don't block the async
    // Tauri executor (exports can take minutes for long recordings).
    let output_path_clone = config.output_path.clone();

    let status = tauri::async_runtime::spawn_blocking(move || {
        std::process::Command::new("ffmpeg")
            .args(&args)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
    })
    .await
    .map_err(|e| format!("Failed to spawn export thread: {}", e))?
    .map_err(|e| format!("Failed to run FFmpeg for export: {}", e))?;

    if status.success() {
        let _ = app.emit("export_progress", ExportProgress {
            percent: 100.0, current_time: 0.0, total_time: 0.0,
        });
        let _ = app.emit("export_complete", &output_path_clone);
        Ok(output_path_clone)
    } else {
        let _ = app.emit("export_failed", "FFmpeg export failed");
        Err("Export failed. Check that FFmpeg is installed and the source file is readable.".to_string())
    }
}

// Directory management
#[derive(Debug, Clone, Serialize)]
struct DirectoryPaths {
    recordings_path: String,
    screenshots_path: String,
}

#[tauri::command]
fn ensure_directories() -> Result<DirectoryPaths, String> {
    let home = std::env::var("HOME")
        .map_err(|_| "Could not find HOME directory")?;
    let home_path = std::path::PathBuf::from(&home);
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
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            app.manage(Mutex::new(RecordingState {
                is_recording: false,
                is_paused: false,
                process: None,
                output_path: String::new(),
            }));
            app.manage(Mutex::new(VideoEditorState {
                current_path: String::new(),
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_screenshot,
            take_screenshot_region,
            copy_image_to_clipboard,
            show_region_selector,
            hide_region_selector,
            show_screenshot_editor,
            hide_screenshot_editor,
            start_recording,
            stop_recording,
            pause_recording,
            resume_recording,
            get_video_devices,
            get_audio_devices,
            get_open_windows,
            get_screens,
            load_settings,
            save_settings,
            get_disk_space,
            hide_main_window,
            show_main_window,
            show_webcam_overlay,
            hide_webcam_overlay,
            hide_and_show_overlay,
            show_and_hide_overlay,
            show_countdown_window,
            hide_countdown_window,
            open_folder,
            open_file,
            copy_text_to_clipboard,
            ensure_directories,
            show_video_editor,
            hide_video_editor,
            get_video_editor_path,
            get_video_info,
            get_video_thumbnail,
            export_video,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
