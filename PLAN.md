# Linux Screen Recorder — Implementation Plan

## Context

Build a professional Linux screen recording desktop app ("Linux Capture") using **Tauri v2 + React** as confirmed by the user. The UI matches 8 design screens from the `stitch/` folder. Recording is handled by a system **FFmpeg** binary invoked from Rust. Primary target is **X11** (XWayland fallback). State is managed with **Zustand**.

---

## Tech Stack

| Layer | Choice |
|---|---|
| Desktop wrapper | Tauri v2 (Rust) |
| Frontend | React 18 + Vite 6 |
| Styling | Tailwind CSS v4 + custom glass-panel CSS |
| Icons | Material Symbols Outlined (Google CDN) |
| Font | Inter (Google Fonts) |
| State | Zustand v5 |
| Recording | System `ffmpeg` binary via Rust `tokio::process` |
| Display | X11 (`x11grab`) with XWayland fallback |
| Audio | PulseAudio (`-f pulse`) |
| Webcam preview | Browser `getUserMedia` API (in renderer) |

---

## Project Structure

```
screen-recorder/
├── package.json                   # Vite + React + Tauri deps
├── vite.config.js
├── index.html
├── tailwind.config.js             # primary=#110df2, bg-dark=#101022
├── src/
│   ├── main.jsx
│   ├── App.jsx                    # Route: MainCapture | Settings | Countdown
│   ├── index.css                  # Tailwind + .glass-panel + .custom-scrollbar
│   ├── components/
│   │   ├── MainCapture/
│   │   │   ├── index.jsx          # Main window shell (header + tabs)
│   │   │   ├── CaptureArea.jsx    # Window/Current Screen/All Screens cards
│   │   │   ├── InputDevices.jsx   # Video/Audio dropdowns + mic level bar
│   │   │   └── WebcamOverlay.jsx  # Draggable preview + shape/position/size controls
│   │   ├── CountdownOverlay.jsx   # Full-screen 3-2-1 countdown + cancel
│   │   └── Settings/
│   │       ├── index.jsx          # Sidebar nav shell
│   │       ├── General.jsx        # Video quality + recording + shortcuts summary
│   │       ├── VideoQuality.jsx   # Resolution/FPS/bitrate/encoder dropdowns
│   │       ├── Shortcuts.jsx      # Hotkey list with Change buttons
│   │       ├── Storage.jsx        # Save path, auto-save, naming pattern, disk slider
│   │       ├── Audio.jsx          # Sources, mic volume meter, format, mute toggle
│   │       └── About.jsx          # Logo, version, links, contributors
│   ├── store/
│   │   ├── appStore.js            # isRecording, isPaused, countdown, activeView
│   │   └── settingsStore.js       # All settings (video/audio/storage/shortcuts)
│   └── hooks/
│       ├── useMediaDevices.js     # Enumerate camera + audio sources via getUserMedia
│       └── useMicLevel.js         # Web Audio AnalyserNode for real-time level bar
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json            # Window: 900x620, resizable, decorations: false
    ├── capabilities/default.json
    └── src/
        ├── main.rs
        ├── lib.rs                 # register_all_commands(), setup plugins
        ├── recorder.rs            # FFmpeg spawn/stop/pause/resume via tokio
        ├── devices.rs             # List /dev/video* and pactl sources
        ├── settings.rs            # Load/save JSON settings to app data dir
        ├── shortcuts.rs           # Register global shortcuts from settings
        └── tray.rs                # System tray icon + recording indicator
```

---

## Design Reference (Stitch screens)

| Screen | Folder |
|---|---|
| Main capture window | `stitch/webcam_overlay_border_transparency/` |
| Countdown overlay | `stitch/recording_countdown_overlay/` |
| Settings — General | `stitch/settings_with_countdown_timer/` |
| Settings — Video Quality | `stitch/settings_video_quality/` |
| Settings — Shortcuts | `stitch/settings_shortcuts/` |
| Settings — Storage | `stitch/settings_storage/` |
| Settings — Audio | `stitch/settings_audio/` |
| Settings — About | `stitch/settings_about/` |

---

## Implementation Phases

### Phase 1 — Project Scaffold

1. Run `npm create tauri-app@latest . -- --template react` inside this folder
2. Install JS deps: `zustand framer-motion`
3. Install Tailwind CSS v4: `@tailwindcss/vite`
4. Configure `tailwind.config.js`:
   - `primary: '#110df2'`, `background-dark: '#101022'`, `background-light: '#f6f5f8'`
   - Font family: `Inter`
   - Border radius presets matching the design
5. Add to `index.css`:
   ```css
   .glass-panel {
     background: rgba(255,255,255,0.03);
     backdrop-filter: blur(12px);
     border: 1px solid rgba(255,255,255,0.08);
   }
   .custom-scrollbar::-webkit-scrollbar { width: 4px; }
   .custom-scrollbar::-webkit-scrollbar-thumb {
     background: rgba(17,13,242,0.3);
     border-radius: 10px;
   }
   ```
6. Add Google Fonts (Inter + Material Symbols Outlined) to `index.html`
7. Configure `tauri.conf.json`: 900×620 window, `decorations: false`, dark theme

### Phase 2 — React UI (all screens, mock data first)

**2a. `App.jsx`** — View router using Zustand `activeView`:
- `'main'` → `<MainCapture />`
- `'settings'` → `<Settings />`
- `'countdown'` → `<CountdownOverlay />`

**2b. `MainCapture/index.jsx`**
- Header: logo + Screenshot/Screen Recording tab switcher + gear icon (→ settings view)
- Footer: Recordings button, Delay picker (Off/3s/5s/10s), **Start Recording** (→ countdown), available space label

**2c. `CaptureArea.jsx`**
- Three radio cards: Window, Current Screen, All Screens
- Selected card gets `border-2 border-primary` highlight

**2d. `InputDevices.jsx`**
- Video Source `<select>` populated from `useMediaDevices`
- Audio Source `<select>`
- Animated mic level bar from `useMicLevel`

**2e. `WebcamOverlay.jsx`**
- `<video>` element fed by `getUserMedia` for live webcam preview
- Draggable within the preview bounds (mouse events)
- Shape toggle: square / circle / rounded-rectangle (CSS `border-radius`)
- Position preset buttons (4 corners: top-left, top-right, bottom-left, bottom-right)
- Overlay size slider (10%–50%)
- Border color + opacity controls (matching `webcam_overlay_border_transparency` screen)

**2f. `CountdownOverlay.jsx`**
- Full-screen dark overlay rendered over the app
- Large countdown number in a tall rounded pill with blue glow
- Framer Motion `animate` scales + fades each number change
- "RECORDING WILL START IN…" label below
- Cancel Recording button + ESC key listener
- On reaching 0: invoke `start_recording`

**2g. Settings screens** (match each design screenshot exactly):
- **General**: two sections — Video Quality quick-form + Recording options (countdown timer, cursor visibility) + Keyboard Shortcuts quick-list
- **VideoQuality**: Resolution/FPS dropdowns, Target Bitrate slider (1–50 Mbps), Output Format dropdown, Encoder dropdown (Software/VAAPI/NVENC), Smart Optimization notice card
- **Shortcuts**: list of 6 hotkeys (Start/Stop, Pause/Resume, Screenshot, Toggle Webcam, Mute Mic, Show/Hide), each with current key combo badge + Change button that enters key-capture mode
- **Storage**: Default Save Location path display + Change Path (directory picker), Auto-save toggle, File Naming Pattern input with `{date}` `{time}` `{app_name}` `{n}` tag chips, Disk Space Warning threshold slider
- **Audio**: System Audio Source + Microphone Input dropdowns, Gain slider with live level meter (-60dB to 0dB bar), AAC/MP3/FLAC tab selector, Mute System Audio toggle
- **About**: App icon, ScreenCap name, version + GPL-3.0 badge, Check for Updates button, Documentation + GitHub Repo cards, Credits & Contributors list with avatars

### Phase 3 — Tauri Rust Backend

**`Cargo.toml` additions:**
```toml
[dependencies]
tauri = { version = "2", features = ["tray-icon"] }
tauri-plugin-global-shortcut = "2"
tauri-plugin-dialog = "2"
tauri-plugin-fs = "2"
tauri-plugin-shell = "2"
tauri-plugin-store = "2"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tokio = { version = "1", features = ["full"] }
```

**Tauri commands to implement:**

| Command | Args | Description |
|---|---|---|
| `start_recording` | `RecordingConfig` | Build + spawn FFmpeg, store child handle in Mutex |
| `stop_recording` | — | Write `q` to FFmpeg stdin, await process exit |
| `pause_recording` | — | Send SIGSTOP to FFmpeg PID |
| `resume_recording` | — | Send SIGCONT to FFmpeg PID |
| `take_screenshot` | `ScreenshotConfig` | `ffmpeg -f x11grab -vframes 1 output.png` |
| `get_video_devices` | — | List `/dev/video*` entries |
| `get_audio_devices` | — | Run `pactl list sources short`, parse names |
| `load_settings` | — | Read JSON from `~/.config/linux-capture/settings.json` |
| `save_settings` | `SettingsJson` | Write settings to config file |
| `open_recordings_folder` | `path` | `xdg-open {path}` |
| `get_disk_space` | `path` | Return free bytes via `statvfs` |
| `pick_directory` | — | `tauri-plugin-dialog` directory picker |

**`recorder.rs` — FFmpeg command construction (X11 + webcam overlay):**
```
ffmpeg
  -f x11grab -r {fps} -s {width}x{height} -i :0.0+{x},{y}
  [-f v4l2 -i /dev/video0]                              # webcam stream
  [-f pulse -i {system_audio_source}]                   # system audio
  [-f pulse -i {mic_source}]                            # microphone
  [-filter_complex "[1:v]scale={ow}:{oh}[cam];
                    [0:v][cam]overlay={x}:{y}[v];
                    [2:a][3:a]amix=inputs=2[a]"
   -map "[v]" -map "[a]"]
  -c:v {encoder} -b:v {bitrate}k
  -c:a {audio_codec} -b:a 192k
  {output_path}
```

**Encoder mapping:**
- Software: `libx264`
- AMD/Intel VAAPI: `h264_vaapi` (requires `-vaapi_device /dev/dri/renderD128`)
- NVIDIA NVENC: `h264_nvenc`

### Phase 4 — Zustand Stores

**`appStore.js`:**
```js
{
  activeView: 'main',       // 'main' | 'settings' | 'countdown'
  isRecording: false,
  isPaused: false,
  countdownValue: 3,        // current countdown number
  delaySeconds: 0,          // 0 | 3 | 5 | 10
  captureMode: 'window',    // 'window' | 'screen' | 'all'
  activeTab: 'screenshot',  // 'screenshot' | 'recording'
  selectedVideoDevice: '',
  selectedAudioDevice: '',
  webcamEnabled: true,
  webcamShape: 'square',    // 'square' | 'circle' | 'rectangle'
  webcamPosition: 'br',     // 'tl' | 'tr' | 'bl' | 'br'
  webcamSize: 25,
  recordingElapsed: 0,
}
```

**`settingsStore.js`** (loaded from + persisted to Tauri store):
```js
{
  video: { resolution: '1920x1080', fps: 60, bitrate: 25, format: 'mp4', encoder: 'libx264', smartOptimize: true },
  audio: { systemSource: 'default', micSource: 'default', micGain: 50, outputFormat: 'aac', muteSystemAudio: false },
  storage: { savePath: '~/Videos/Captures', autoSave: true, namingPattern: 'Cap_{date}_{time}_{n}', diskWarningMB: 500 },
  shortcuts: {
    startStop: 'Ctrl+Alt+R',
    pauseResume: 'Ctrl+Alt+P',
    screenshot: 'PrintScreen',
    toggleWebcam: 'Ctrl+Alt+W',
    muteMic: 'Ctrl+Alt+M',
    showHide: 'Ctrl+Alt+H',
  }
}
```

### Phase 5 — Global Shortcuts + System Tray

**`shortcuts.rs`:**
- On app start: read settings, register all shortcuts via `tauri-plugin-global-shortcut`
- Each shortcut emits a Tauri event to the frontend or calls the relevant command directly
- When Settings → Shortcuts saves: unregister all → re-register with new combos

**`tray.rs`:**
- Default: blue icon, menu items: "Show Window", "Quit"
- While recording: red icon, additional item: "Stop Recording"
- Click tray icon → show/focus main window

### Phase 6 — IPC Wiring

Frontend calls:
```js
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

// Start recording (after countdown)
await invoke('start_recording', { config: buildRecordingConfig() })

// Listen for elapsed time updates from Rust
await listen('recording-elapsed', (e) => setElapsed(e.payload))

// Listen for disk space warnings
await listen('disk-warning', (e) => showWarning(e.payload))
```

---

## Design Tokens (from Stitch source)

```
primary:          #110df2
background-dark:  #101022
background-light: #f6f5f8
glass-panel:      rgba(255,255,255,0.03) + blur(12px) + border rgba(255,255,255,0.08)
scrollbar-thumb:  rgba(17,13,242,0.3)
```

---

## System Requirements

- Linux with X11 or XWayland
- `ffmpeg` installed (system package)
- `pulseaudio` or `pipewire-pulse`
- `libwebkit2gtk-4.1-dev`, `libgtk-3-dev` (Tauri build deps)
- Rust toolchain (for building from source)

---

## Verification Steps

1. `npm run tauri dev` — app opens at 900×620, dark glass UI
2. Webcam preview appears in overlay panel
3. Mic level bar animates in real time
4. Click Start Recording → countdown 3→2→1 → FFmpeg spawns → output file written
5. Stop recording → file is playable
6. Switch encoder to VAAPI → FFmpeg uses `h264_vaapi`
7. Open Settings → Shortcuts → change a hotkey → works while app is minimized
8. Settings persist after closing and reopening app
9. System tray shows red icon during recording, reverts on stop
10. Disk warning notification fires when free space < threshold
