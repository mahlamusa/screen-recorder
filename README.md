# ScreenCapture

**A cross-platform screen recorder, screenshot tool, and video editor for the desktop** — built with Tauri v2 (Rust) and React. Record your screen, a window, or a custom region with system audio and microphone, overlay your webcam, then trim, caption, and export — all in one app.

> Formerly **Linux Capture**. Currently available for **Linux** (X11/XWayland); **Windows support is in progress** — see the [roadmap](#roadmap). The name *ScreenCapture* is an interim brand.

[![CI](https://github.com/mahlamusa/screen-recorder/actions/workflows/ci.yml/badge.svg)](https://github.com/mahlamusa/screen-recorder/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20(planned)-lightgrey)]()
[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%20v2-24C8D8)](https://tauri.app)

---

## Features

- **Screen recording** — full screen, specific window, or drag-to-select region, at up to 60 FPS with configurable bitrate
- **Audio** — system audio and/or microphone, with live mic level meter and per-source controls
- **Webcam overlay** — draggable bubble with shapes (square/circle/rounded), positions, borders, and real-time **background effects** (blur / replace, powered by MediaPipe)
- **Screenshots** — full screen, window, or region, opening straight into a built-in editor
- **Video editor** — multi-track timeline: trim, captions with styling, music tracks, and export presets
- **Countdown overlay** — configurable 3/5/10 s delay before recording starts
- **Global shortcuts** — start/stop, pause/resume, screenshot, toggle webcam, mute mic, show/hide — all rebindable
- **System tray** — recording indicator and quick actions
- **Encoder choice** — software (libx264) and hardware (VAAPI / NVENC; AMF & QSV planned for Windows)
- **Pause/resume** — segment-based recording merged into a single file on stop

## Tech Stack

| Layer | Technology |
|---|---|
| Desktop shell | [Tauri v2](https://tauri.app) (Rust) |
| Frontend | React 18 + Vite |
| Styling | Tailwind CSS v4 |
| State | Zustand |
| Capture engine | ffmpeg CLI (`x11grab` + PulseAudio on Linux; `gdigrab` + WASAPI loopback planned on Windows) |
| Background effects | MediaPipe Tasks Vision |

## Getting Started (Linux)

**Prerequisites:** X11 or XWayland session, plus system packages (ffmpeg, wmctrl, WebKitGTK, etc.) and the Rust toolchain.

```bash
# Install system dependencies (Debian/Ubuntu and Fedora/RHEL supported)
npm run setup

# Install JS dependencies
npm install

# Run in development mode
npm run tauri dev
```

> **Note:** Wayland-only sessions are not supported yet — run the app under XWayland.

## Building

```bash
# Production frontend build
npm run build

# Full desktop bundle (.deb / .rpm / AppImage)
npm run tauri build
```

## Testing

```bash
# Frontend unit tests (vitest)
npm test

# Rust backend tests (includes ffmpeg-based recording tests; requires ffmpeg)
cd src-tauri && cargo test

# X11 integration tests (window picking, multi-monitor detection; needs Xvfb)
xvfb-run -a scripts/test-x11.sh
```

## Project Structure

```
src/                  React frontend (components, hooks, Zustand stores, utils)
src-tauri/            Rust backend (Tauri commands, ffmpeg recorder, X11/window
                      management, media server, video editor engine)
stitch/               UI design references
docs/                 Project docs (incl. naming due diligence)
scripts/              Setup and integration-test scripts
.specs/               Local specifications (gitignored; Windows spec lives here)
```

## Roadmap

- [x] Linux screen/window/region recording with audio
- [x] Screenshot + video editors
- [x] Webcam overlay with background effects
- [ ] **Windows support with full feature parity** — tracked in [#9](https://github.com/mahlamusa/screen-recorder/issues/9) (full specification embedded in the issue)
- [ ] Tag-driven releases: Windows NSIS installer + Linux packages + auto-updater
- [ ] SignPath code signing for Windows builds

## Contributing

Issues and pull requests are welcome. Please run `npm test` and `cargo test` before submitting, and keep Linux behavior intact when touching platform code (see the Windows spec in [#9](https://github.com/mahlamusa/screen-recorder/issues/9) for the platform-abstraction direction).

## License

[GPL-3.0](LICENSE) — free to use, modify, and distribute under the terms of the license. Windows builds bundle a GPL build of ffmpeg; see the About screen in the app for details.
