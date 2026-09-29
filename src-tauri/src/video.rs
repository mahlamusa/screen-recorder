//! Backend for the video editor: probing, thumbnails / preview frames, and
//! exporting an edited cut (kept segments joined) with progress reporting.

use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub path: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_audio: bool,
    pub video_codec: String,
    pub audio_codec: Option<String>,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportJob {
    pub input: String,
    pub output: String,
    pub segments: Vec<Segment>,
    /// mp4 | webm | gif
    pub format: String,
    /// high | medium | small
    pub quality: String,
    #[serde(default)]
    pub remove_audio: bool,
}

/// The running export (at most one), so it can be cancelled.
#[derive(Default)]
pub struct ExportState {
    pub child: Option<Child>,
    pub cancelled: bool,
}

fn missing_tool(tool: &str, e: std::io::Error) -> String {
    format!("Could not run {} ({}). Make sure ffmpeg is installed (sudo apt install ffmpeg).", tool, e)
}

fn tail(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

fn parse_rate(r: &str) -> f64 {
    match r.split_once('/') {
        Some((n, d)) => {
            let (n, d): (f64, f64) = (n.parse().unwrap_or(0.0), d.parse().unwrap_or(1.0));
            if d > 0.0 { n / d } else { 0.0 }
        }
        None => r.parse().unwrap_or(0.0),
    }
}

/// Read duration, size, frame rate and streams with ffprobe.
pub fn probe(path: &str) -> Result<VideoInfo> {
    if !Path::new(path).is_file() {
        return Err(format!("The video file was not found: {}", path));
    }
    let out = Command::new("ffprobe")
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| missing_tool("ffprobe", e))?;
    if !out.status.success() {
        return Err(format!(
            "This file could not be read as a video: {}",
            tail(&String::from_utf8_lossy(&out.stderr), 2)
        ));
    }
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| format!("Unexpected ffprobe output: {}", e))?;
    let streams = json["streams"].as_array().cloned().unwrap_or_default();
    let video = streams
        .iter()
        .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1)
        .ok_or("This file has no video stream")?;
    let audio = streams.iter().find(|s| s["codec_type"] == "audio");
    let duration = json["format"]["duration"]
        .as_str()
        .and_then(|d| d.parse::<f64>().ok())
        .or_else(|| video["duration"].as_str().and_then(|d| d.parse().ok()))
        .unwrap_or(0.0);
    if duration <= 0.0 {
        return Err("The video's length could not be determined (the file may be incomplete or still being written)".into());
    }
    Ok(VideoInfo {
        path: path.to_string(),
        duration,
        width: video["width"].as_u64().unwrap_or(0) as u32,
        height: video["height"].as_u64().unwrap_or(0) as u32,
        fps: {
            let avg = parse_rate(video["avg_frame_rate"].as_str().unwrap_or("0"));
            if avg > 0.0 && avg <= 240.0 { avg } else { parse_rate(video["r_frame_rate"].as_str().unwrap_or("30")).clamp(1.0, 240.0) }
        },
        has_audio: audio.is_some(),
        video_codec: video["codec_name"].as_str().unwrap_or("?").to_string(),
        audio_codec: audio.and_then(|a| a["codec_name"].as_str()).map(String::from),
        size_bytes: json["format"]["size"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0),
    })
}

/// One frame at `time` as a JPEG data URL (fast seek), scaled to `height`.
pub fn frame(path: &str, time: f64, height: u32) -> Result<String> {
    let out = Command::new("ffmpeg")
        .args(["-hide_banner", "-loglevel", "error", "-ss", &format!("{:.3}", time.max(0.0)), "-i", path])
        .args(["-frames:v", "1", "-vf", &format!("scale=-2:{}", height), "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "5", "-"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| missing_tool("ffmpeg", e))?;
    if !out.status.success() || out.stdout.is_empty() {
        return Err(format!("Could not read a frame at {:.1}s: {}", time, tail(&String::from_utf8_lossy(&out.stderr), 2)));
    }
    Ok(format!("data:image/jpeg;base64,{}", crate::x11::base64(&out.stdout)))
}

/// `count` evenly spaced frames for the timeline filmstrip.
pub fn thumbnails(path: &str, duration: f64, count: usize, height: u32) -> Result<Vec<String>> {
    let count = count.clamp(1, 60);
    (0..count)
        .map(|i| {
            // Sample the middle of each slot; stay clear of the very end
            let t = ((i as f64 + 0.5) / count as f64 * duration).min((duration - 0.05).max(0.0));
            frame(path, t, height)
        })
        .collect()
}

/// Validate and normalise the kept segments against the video length.
pub fn clean_segments(segments: &[Segment], duration: f64) -> Result<Vec<Segment>> {
    let mut segs: Vec<Segment> = segments
        .iter()
        .map(|s| Segment { start: s.start.max(0.0), end: s.end.min(duration) })
        .filter(|s| s.end - s.start >= 0.05)
        .collect();
    segs.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap());
    if segs.is_empty() {
        return Err("Nothing is left to export — every part of the video has been cut".into());
    }
    Ok(segs)
}

/// ffmpeg arguments that export the kept segments joined together.
pub fn export_args(job: &ExportJob, info: &VideoInfo, segments: &[Segment], output: &str) -> Result<Vec<String>> {
    let audio = info.has_audio && !job.remove_audio && job.format != "gif";
    let n = segments.len();
    let mut filter = String::new();
    for (i, s) in segments.iter().enumerate() {
        filter.push_str(&format!("[0:v]trim=start={:.3}:end={:.3},setpts=PTS-STARTPTS[v{}];", s.start, s.end, i));
        if audio {
            filter.push_str(&format!("[0:a]atrim=start={:.3}:end={:.3},asetpts=PTS-STARTPTS[a{}];", s.start, s.end, i));
        }
    }
    for i in 0..n {
        filter.push_str(&format!("[v{}]", i));
        if audio {
            filter.push_str(&format!("[a{}]", i));
        }
    }
    filter.push_str(&format!("concat=n={}:v=1:a={}[vc]", n, audio as u8));
    if audio {
        filter.push_str("[ac]");
    }

    let mut args: Vec<String> = ["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-i", &job.input]
        .iter()
        .map(|s| s.to_string())
        .collect();

    match job.format.as_str() {
        "gif" => {
            let (fps, width) = match job.quality.as_str() {
                "high" => (20, 1280),
                "small" => (10, 480),
                _ => (15, 800),
            };
            filter.push_str(&format!(
                ";[vc]fps={},scale='min({},iw)':-2:flags=lanczos,split[g1][g2];[g1]palettegen=stats_mode=diff[p];[g2][p]paletteuse=dither=bayer:bayer_scale=5[out]",
                fps, width
            ));
            args.extend(["-filter_complex".into(), filter, "-map".into(), "[out]".into(), "-loop".into(), "0".into()]);
        }
        "webm" => {
            let crf = match job.quality.as_str() { "high" => "28", "small" => "42", _ => "35" };
            filter.push_str(";[vc]format=yuv420p[vo]");
            args.extend(["-filter_complex".into(), filter, "-map".into(), "[vo]".into()]);
            if audio {
                args.extend(["-map".into(), "[ac]".into(), "-c:a".into(), "libopus".into(), "-b:a".into(), "128k".into()]);
            }
            args.extend(
                ["-c:v", "libvpx-vp9", "-crf", crf, "-b:v", "0", "-deadline", "good", "-cpu-used", "5", "-row-mt", "1"]
                    .iter()
                    .map(|s| s.to_string()),
            );
        }
        "mp4" => {
            let crf = match job.quality.as_str() { "high" => "18", "small" => "28", _ => "23" };
            // Even dimensions for yuv420p
            filter.push_str(";[vc]scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[vo]");
            args.extend(["-filter_complex".into(), filter, "-map".into(), "[vo]".into()]);
            if audio {
                args.extend(["-map".into(), "[ac]".into(), "-c:a".into(), "aac".into(), "-b:a".into(), "192k".into()]);
            }
            args.extend(
                ["-c:v", "libx264", "-preset", "veryfast", "-crf", crf, "-movflags", "+faststart"]
                    .iter()
                    .map(|s| s.to_string()),
            );
        }
        other => return Err(format!("Unsupported export format: {}", other)),
    }
    args.push(output.to_string());
    Ok(args)
}

/// Where ffmpeg writes while exporting: a hidden file next to the target,
/// renamed into place only on success (so the original is never clobbered
/// by a failed or cancelled export, even when overwriting it).
pub fn temp_output(output: &str) -> PathBuf {
    let p = Path::new(output);
    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    p.with_file_name(format!(".{}.exporting", name))
}

/// Run an export, calling `on_progress` with 0..1. Blocking.
pub fn run_export(
    job: &ExportJob,
    state: &Mutex<ExportState>,
    mut on_progress: impl FnMut(f64),
) -> Result<String> {
    let info = probe(&job.input)?;
    let segments = clean_segments(&job.segments, info.duration)?;
    let total: f64 = segments.iter().map(|s| s.end - s.start).sum();
    if let Some(parent) = Path::new(&job.output).parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {}", parent.display(), e))?;
    }
    let tmp = temp_output(&job.output);
    // ffmpeg picks the muxer from the extension; ".exporting" has none
    let mut args = export_args(job, &info, &segments, &tmp.to_string_lossy())?;
    let muxer = match job.format.as_str() { "gif" => "gif", "webm" => "webm", _ => "mp4" };
    let out = args.pop().unwrap();
    args.extend(["-f".into(), muxer.into(), out]);

    let mut child = Command::new("ffmpeg")
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| missing_tool("ffmpeg", e))?;
    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    // Drain stderr on a thread so a full pipe can't stall ffmpeg
    let err_reader = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s);
        s
    });
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.child.is_some() {
            let _ = child.kill();
            return Err("Another export is already running".into());
        }
        guard.child = Some(child);
        guard.cancelled = false;
    }

    // -progress lines: out_time_us=12345678 … progress=continue|end
    for line in BufReader::new(stdout).lines().map_while(|l| l.ok()) {
        if let Some(us) = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms=")) {
            if let Ok(us) = us.trim().parse::<f64>() {
                on_progress((us / 1_000_000.0 / total).clamp(0.0, 1.0));
            }
        }
    }

    let (status, cancelled) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let cancelled = guard.cancelled;
        let status = guard.child.take().map(|mut c| c.wait());
        (status, cancelled)
    };
    let stderr_text = err_reader.join().unwrap_or_default();
    let ok = matches!(status, Some(Ok(s)) if s.success());
    if cancelled || !ok {
        let _ = std::fs::remove_file(&tmp);
        return Err(if cancelled {
            "Export cancelled".into()
        } else {
            // Name the file the user chose, not the hidden temporary one
            let detail = tail(&stderr_text, 4).replace(&*tmp.to_string_lossy(), &job.output);
            if detail.is_empty() { "ffmpeg stopped without finishing the export".into() } else { format!("The export failed:\n{}", detail) }
        });
    }
    std::fs::rename(&tmp, &job.output).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not save the exported video as {}: {}", job.output, e)
    })?;
    on_progress(1.0);
    Ok(job.output.clone())
}

/// Stop the running export, if any. Returns whether one was running.
pub fn cancel(state: &Mutex<ExportState>) -> bool {
    let Ok(mut guard) = state.lock() else { return false };
    let ExportState { child, cancelled } = &mut *guard;
    match child.as_mut() {
        Some(child) => {
            *cancelled = true;
            let _ = child.kill();
            true
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_test_video(dir: &Path, audio: bool) -> String {
        let path = dir.join("in put.mp4");
        let mut cmd = Command::new("ffmpeg");
        cmd.args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=6"]);
        if audio {
            cmd.args(["-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-c:a", "aac"]);
        }
        let status = cmd.args(["-c:v", "libx264", "-pix_fmt", "yuv420p"]).arg(&path).status().unwrap();
        assert!(status.success());
        path.to_string_lossy().to_string()
    }

    fn ffmpeg_available() -> bool {
        Command::new("ffmpeg").arg("-version").output().is_ok()
    }

    #[test]
    fn segments_are_clamped_sorted_and_must_leave_something() {
        let segs = clean_segments(
            &[Segment { start: 4.0, end: 99.0 }, Segment { start: -1.0, end: 1.0 }, Segment { start: 2.0, end: 2.01 }],
            6.0,
        )
        .unwrap();
        assert_eq!(segs, vec![Segment { start: 0.0, end: 1.0 }, Segment { start: 4.0, end: 6.0 }]);
        assert!(clean_segments(&[], 6.0).unwrap_err().contains("Nothing is left"));
    }

    #[test]
    fn exports_the_kept_parts_in_every_format() {
        if !ffmpeg_available() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("lc-video-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let input = make_test_video(&dir, true);
        let info = probe(&input).unwrap();
        assert!((info.duration - 6.0).abs() < 0.2 && info.has_audio && info.width == 320);

        let state = Mutex::new(ExportState::default());
        for (format, remove_audio) in [("mp4", false), ("webm", false), ("gif", false), ("mp4", true)] {
            let output = dir.join(format!("out-{}-{}.{}", format, remove_audio, format)).to_string_lossy().to_string();
            let job = ExportJob {
                input: input.clone(),
                output: output.clone(),
                // keep 0–1.5 s and 3–4 s → 2.5 s
                segments: vec![Segment { start: 0.0, end: 1.5 }, Segment { start: 3.0, end: 4.0 }],
                format: format.into(),
                quality: "medium".into(),
                remove_audio,
            };
            let mut last = 0.0;
            run_export(&job, &state, |p| last = p).unwrap_or_else(|e| panic!("{} export failed: {}", format, e));
            assert_eq!(last, 1.0);
            let out = probe(&output).unwrap();
            assert!((out.duration - 2.5).abs() < 0.25, "{}: duration {}", format, out.duration);
            assert_eq!(out.has_audio, format != "gif" && !remove_audio, "{} audio", format);
            assert!(!temp_output(&output).exists());
        }

        // Overwriting the input itself is safe: ffmpeg writes a temp file first
        let job = ExportJob {
            input: input.clone(),
            output: input.clone(),
            segments: vec![Segment { start: 1.0, end: 3.0 }],
            format: "mp4".into(),
            quality: "small".into(),
            remove_audio: false,
        };
        run_export(&job, &state, |_| {}).unwrap();
        assert!((probe(&input).unwrap().duration - 2.0).abs() < 0.25);

        assert_eq!(thumbnails(&input, 2.0, 4, 60).unwrap().len(), 4);
        assert!(frame(&input, 1.0, 60).unwrap().starts_with("data:image/jpeg;base64,/9j/"));
        assert!(probe(&dir.join("missing.mp4").to_string_lossy()).unwrap_err().contains("not found"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
