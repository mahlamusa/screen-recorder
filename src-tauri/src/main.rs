#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;
use std::path::PathBuf;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

// Recording state
struct RecordingState {
    is_recording: bool,
    is_paused: bool,
}

unsafe impl Send for RecordingState {}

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

// Recording config passed from frontend
#[derive(Debug, Deserialize)]
struct RecordingConfig {
    width: u32,
    height: u32,
    fps: u32,
    output_path: String,
    audio_enabled: bool,
    webcam_enabled: bool,
    encoder: String,
    bitrate: u32,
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

// Recording commands
#[tauri::command]
async fn start_recording(
    config: RecordingConfig,
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<String, String> {
    let mut state_guard = state.lock().map_err(|e| e.to_string())?;

    if state_guard.is_recording {
        return Err("Already recording".to_string());
    }

    // For now, just mark as recording
    // In production, this would spawn FFmpeg
    state_guard.is_recording = true;

    // Emit event to frontend
    let _ = app.emit("recording_started", ());

    Ok(config.output_path)
}

#[tauri::command]
async fn stop_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let mut state_guard = state.lock().map_err(|e| e.to_string())?;

    if !state_guard.is_recording {
        return Err("Not recording".to_string());
    }

    state_guard.is_recording = false;
    state_guard.is_paused = false;

    // Emit event to frontend
    let _ = app.emit("recording_stopped", ());

    Ok(())
}

#[tauri::command]
async fn pause_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let mut state_guard = state.lock().map_err(|e| e.to_string())?;

    if !state_guard.is_recording {
        return Err("Not recording".to_string());
    }

    state_guard.is_paused = true;

    // Emit event to frontend
    let _ = app.emit("recording_paused", ());

    Ok(())
}

#[tauri::command]
async fn resume_recording(
    state: State<'_, Mutex<RecordingState>>,
    app: AppHandle,
) -> Result<(), String> {
    let mut state_guard = state.lock().map_err(|e| e.to_string())?;

    if !state_guard.is_recording {
        return Err("Not recording".to_string());
    }

    state_guard.is_paused = false;

    // Emit event to frontend
    let _ = app.emit("recording_resumed", ());

    Ok(())
}

#[tauri::command]
fn get_video_devices() -> Vec<DeviceInfo> {
    // For now, return mock devices
    // In production, this would query /dev/video* devices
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
    // For now, return mock devices
    // In production, this would use pactl to list audio sources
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
    // For now, return default settings
    // In production, this would load from config file
    Ok(Settings {
        video: VideoSettings {
            resolution: "1920x1080".to_string(),
            fps: 60,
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
            save_path: std::path::PathBuf::from("~/Videos/Captures")
                .to_string_lossy()
                .to_string(),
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
    // For now, just log the settings
    // In production, this would save to config file
    Ok(())
}

#[tauri::command]
fn get_disk_space(_path: &str) -> Result<DiskSpaceInfo, String> {
    // For now, return mock values
    // In production, this would use df command or sysinfo crate
    Ok(DiskSpaceInfo {
        available_bytes: 256 * 1024 * 1024 * 1024, // 256 GB
        total_bytes: 512 * 1024 * 1024 * 1024,     // 512 GB
        used_bytes: 256 * 1024 * 1024 * 1024,      // 256 GB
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
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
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
    // Hide main window
    if let Some(main_window) = app.get_webview_window("main") {
        main_window.hide().map_err(|e| e.to_string())?;
    }

    // Show webcam overlay
    if let Some(overlay_window) = app.get_webview_window("webcam-overlay") {
        overlay_window.show().map_err(|e| e.to_string())?;
        overlay_window.set_always_on_top(true).map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
async fn show_and_hide_overlay(app: AppHandle) -> Result<(), String> {
    // Hide webcam overlay
    if let Some(overlay_window) = app.get_webview_window("webcam-overlay") {
        overlay_window.hide().map_err(|e| e.to_string())?;
    }

    // Show main window
    if let Some(main_window) = app.get_webview_window("main") {
        main_window.show().map_err(|e| e.to_string())?;
        main_window.set_focus().map_err(|e| e.to_string())?;
    }

    Ok(())
}

// Directory management
#[tauri::command]
fn ensure_directories() -> Result<DirectoryPaths, String> {
    // Get home directory from environment
    let home = std::env::var("HOME")
        .map_err(|_| "Could not find HOME directory")?;
    let home_path = std::path::PathBuf::from(&home);
    let videos_dir = home_path.join("Videos");
    let recordings_dir = videos_dir.join("Captures");
    let screenshots_dir = videos_dir.join("Screenshots");

    // Create Videos directory if it doesn't exist
    std::fs::create_dir_all(&videos_dir).map_err(|e| format!("Failed to create Videos directory: {}", e))?;

    // Create recordings directory
    std::fs::create_dir_all(&recordings_dir).map_err(|e| format!("Failed to create Captures directory: {}", e))?;

    // Create screenshots directory
    std::fs::create_dir_all(&screenshots_dir).map_err(|e| format!("Failed to create Screenshots directory: {}", e))?;

    Ok(DirectoryPaths {
        recordings_path: recordings_dir.to_string_lossy().to_string(),
        screenshots_path: screenshots_dir.to_string_lossy().to_string(),
    })
}

#[derive(Debug, Clone, Serialize)]
struct DirectoryPaths {
    recordings_path: String,
    screenshots_path: String,
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            app.manage(Mutex::new(RecordingState {
                is_recording: false,
                is_paused: false,
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_recording,
            stop_recording,
            pause_recording,
            resume_recording,
            get_video_devices,
            get_audio_devices,
            load_settings,
            save_settings,
            get_disk_space,
            hide_main_window,
            show_main_window,
            show_webcam_overlay,
            hide_webcam_overlay,
            hide_and_show_overlay,
            show_and_hide_overlay,
            ensure_directories,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
