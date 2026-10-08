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
    /// Where the audio stream ends (it can stop before the video)
    #[serde(skip)]
    pub audio_end: Option<f64>,
    /// How late the video starts relative to the file (and the audio)
    #[serde(skip)]
    pub video_delay: f64,
    /// Sample rate and channel layout, so silence matches the real audio
    #[serde(skip)]
    pub audio_format: Option<(u32, String)>,
}

/// Where a stream ends: its start plus the `duration` field, or else the
/// `DURATION` tag Matroska/WebM use instead ("00:00:03.500000000"), which
/// already is the end time (it includes the start offset).
fn stream_end(stream: &serde_json::Value) -> Option<f64> {
    let duration = stream["duration"].as_str().and_then(|v| v.parse::<f64>().ok());
    duration.map(|d| start_of(stream) + d).or_else(|| {
        let tag = stream["tags"]["DURATION"].as_str()?;
        let mut parts = tag.split(':').rev();
        let secs: f64 = parts.next()?.parse().ok()?;
        let mins: f64 = parts.next().unwrap_or("0").parse().ok()?;
        let hours: f64 = parts.next().unwrap_or("0").parse().ok()?;
        Some(hours * 3600.0 + mins * 60.0 + secs)
    })
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
    /// Where the clip sits on the editor's timeline (seconds). Clips are
    /// exported in timeline order; space between them becomes black and
    /// silence. Without it, segments play back to back in source order.
    #[serde(default)]
    pub at: Option<f64>,
}

impl Segment {
    /// Timeline position (set for every segment returned by clean_segments)
    fn at(&self) -> f64 {
        self.at.unwrap_or(0.0)
    }
    fn timeline_end(&self) -> f64 {
        self.at() + self.end - self.start
    }
}

/// A piece of the exported video, in order: a clip of the source, or a gap.
enum Piece<'a> {
    Clip(&'a Segment),
    Gap(f64),
}

/// The clips and the gaps between them, in timeline order.
fn pieces(segments: &[Segment]) -> Vec<Piece<'_>> {
    let mut out = Vec::new();
    let mut cursor = 0.0;
    for s in segments {
        if s.at() - cursor > 0.01 {
            out.push(Piece::Gap(s.at() - cursor));
        }
        out.push(Piece::Clip(s));
        cursor = s.timeline_end();
    }
    out
}

#[derive(Debug, Clone, Default, Deserialize)]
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
    /// Text burned into the picture
    #[serde(default)]
    pub titles: Vec<Title>,
    /// Caption times are timeline (output) times rather than source times
    #[serde(default)]
    pub titles_on_timeline: bool,
    /// Music and other sounds on the audio tracks
    #[serde(default)]
    pub audio_clips: Vec<AudioClip>,
    /// Volume of the recording's own sound (1 = unchanged, 0 = silent; absent = 1)
    #[serde(default)]
    pub video_volume: Option<f64>,
    /// original | 1080 | 720 | 480 (height, never upscaled) | vertical (1080×1920)
    #[serde(default = "original_size")]
    pub size: String,
}

fn original_size() -> String {
    "original".into()
}

fn unit_volume() -> f64 {
    1.0
}

/// A sound on an audio track: the part `start`–`end` (seconds) of the file
/// at `path`, placed at timeline time `at`, with a volume and fades.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioClip {
    pub path: String,
    pub start: f64,
    pub end: f64,
    pub at: f64,
    #[serde(default = "unit_volume")]
    pub volume: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
}

/// A file imported into the editor (music, another video, a picture).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    /// video | audio | image
    pub kind: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub has_audio: bool,
}

/// Peak loudness (0–1, relative to the loudest moment) of a file's sound
/// in `buckets` equal slices, for drawing a waveform.
pub fn audio_peaks(path: &str, buckets: usize) -> Result<Vec<f32>> {
    let buckets = buckets.clamp(1, 4000);
    let out = Command::new("ffmpeg")
        .args(["-hide_banner", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", "2000", "-f", "s16le", "-"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| missing_tool("ffmpeg", e))?;
    if !out.status.success() {
        return Err(format!("The sound of {} could not be read: {}", path, tail(&String::from_utf8_lossy(&out.stderr), 2)));
    }
    let samples: Vec<f32> = out.stdout.chunks_exact(2).map(|b| (i16::from_le_bytes([b[0], b[1]]) as f32).abs()).collect();
    if samples.is_empty() {
        return Ok(vec![0.0; buckets]);
    }
    let per = samples.len() as f64 / buckets as f64;
    let mut peaks: Vec<f32> = (0..buckets)
        .map(|i| {
            let a = (i as f64 * per) as usize;
            let b = (((i + 1) as f64 * per) as usize).clamp(a + 1, samples.len());
            samples[a.min(samples.len() - 1)..b].iter().cloned().fold(0.0, f32::max)
        })
        .collect();
    let max = peaks.iter().cloned().fold(0.0, f32::max);
    if max > 0.0 {
        peaks.iter_mut().for_each(|p| *p /= max);
    }
    Ok(peaks)
}

/// Probe a file for the editor's tracks: any video, audio or still image.
pub fn probe_media(path: &str) -> Result<MediaInfo> {
    if !Path::new(path).is_file() {
        return Err(format!("The file was not found: {}", path));
    }
    let out = Command::new("ffprobe")
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| missing_tool("ffprobe", e))?;
    if !out.status.success() {
        return Err(format!("This file could not be read as audio, video or an image: {}", tail(&String::from_utf8_lossy(&out.stderr), 2)));
    }
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| format!("Unexpected ffprobe output: {}", e))?;
    let streams = json["streams"].as_array().cloned().unwrap_or_default();
    let video = streams.iter().find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1);
    let has_audio = streams.iter().any(|s| s["codec_type"] == "audio");
    let duration = json["format"]["duration"].as_str().and_then(|d| d.parse::<f64>().ok()).unwrap_or(0.0);
    let format = json["format"]["format_name"].as_str().unwrap_or("");
    let still = video.is_some() && (format.contains("image2") || format.contains("_pipe") || duration <= 0.0);
    let kind = match (video, has_audio) {
        (Some(_), _) if still => "image",
        (Some(_), _) => "video",
        (None, true) => "audio",
        (None, false) => return Err("This file has no sound or picture the editor can use".into()),
    };
    if kind != "image" && duration <= 0.0 {
        return Err("The file's length could not be determined (it may be incomplete)".into());
    }
    Ok(MediaInfo {
        path: path.to_string(),
        kind: kind.into(),
        duration: if kind == "image" { 0.0 } else { duration },
        width: video.and_then(|v| v["width"].as_u64()).unwrap_or(0) as u32,
        height: video.and_then(|v| v["height"].as_u64()).unwrap_or(0) as u32,
        has_audio,
    })
}

/// A caption shown over the source time range `start`–`end` (the parts of
/// it that survive the cuts).
#[derive(Debug, Clone, Deserialize)]
pub struct Title {
    pub text: String,
    pub start: f64,
    pub end: f64,
    /// top | center | bottom
    #[serde(default)]
    pub position: String,
    /// small | medium | large
    #[serde(default)]
    pub size: String,
}

/// Where the source range `start`–`end` ends up in the exported video,
/// given the placed segments (from clean_segments): one output range per
/// clip showing part of it. Mirrors timelineRanges in src/utils/clips.js.
pub fn output_ranges(segments: &[Segment], start: f64, end: f64) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = Vec::new();
    for s in segments {
        let offset = s.at();
        let (a, b) = (start.max(s.start), end.min(s.end));
        if b - a > 0.001 {
            let range = (offset + a - s.start, offset + b - s.start);
            // Pieces that touch across a cut become one range
            match out.last_mut() {
                Some(last) if (range.0 - last.1).abs() < 0.001 => last.1 = range.1,
                _ => out.push(range),
            }
        }
    }
    out
}

/// Caption font size as a fraction of the frame height (as in the preview).
fn caption_scale(size: &str) -> f64 {
    match size {
        "small" => 0.045,
        "large" => 0.09,
        _ => 0.065,
    }
}

/// How many characters fit on one caption line: drawtext never wraps, so
/// captions are wrapped to 90% of the frame width (average glyph ≈ 0.55 em).
/// Kept in step with captionMaxChars in src/utils/videoEdit.js.
pub fn caption_max_chars(frame_w: u32, frame_h: u32, size: &str) -> usize {
    let glyph = 0.55 * frame_h as f64 * caption_scale(size);
    ((0.9 * frame_w as f64 / glyph).floor() as usize).max(8)
}

/// Word-wrap `text` to `max` characters per line, keeping the user's line
/// breaks and splitting words that are longer than a line.
/// Kept in step with wrapCaption in src/utils/videoEdit.js.
pub fn wrap_text(text: &str, max: usize) -> String {
    let mut lines: Vec<String> = Vec::new();
    for paragraph in text.trim().lines() {
        let mut line = String::new();
        for word in paragraph.split_whitespace() {
            let mut word: Vec<char> = word.chars().collect();
            while word.len() > max {
                if !line.is_empty() {
                    lines.push(std::mem::take(&mut line));
                }
                lines.push(word.drain(..max).collect());
            }
            let word: String = word.into_iter().collect();
            if word.is_empty() {
                continue;
            }
            if !line.is_empty() && line.chars().count() + 1 + word.chars().count() > max {
                lines.push(std::mem::take(&mut line));
            }
            if !line.is_empty() {
                line.push(' ');
            }
            line.push_str(&word);
        }
        lines.push(line);
    }
    lines.join("\n")
}

/// The frame captions are drawn on: the source picture, or the 9:16 frame
/// for vertical exports (captions sit on the frame, not the letterboxed video).
fn caption_frame(job: &ExportJob, info: &VideoInfo) -> (u32, u32) {
    if job.size == "vertical" { (1080, 1920) } else { (info.width.max(1), info.height.max(1)) }
}

/// Each caption's text as drawn: wrapped to fit the frame.
fn caption_texts(job: &ExportJob, info: &VideoInfo) -> Vec<String> {
    let (w, h) = caption_frame(job, info);
    job.titles.iter().map(|t| wrap_text(&t.text, caption_max_chars(w, h, &t.size))).collect()
}

/// drawtext can centre each line of a multi-line caption from ffmpeg 6.1;
/// older builds draw them left-aligned rather than fail.
fn drawtext_can_center() -> bool {
    static SUPPORTED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *SUPPORTED.get_or_init(|| {
        Command::new("ffmpeg")
            .args(["-hide_banner", "-h", "filter=drawtext"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).contains("text_align"))
            .unwrap_or(false)
    })
}

/// A path inside a quoted filter option: the filtergraph parser removes
/// the quotes, then drawtext splits options at ':' and unescapes '\'.
fn filter_path(path: &Path) -> Result<String> {
    let path = path.to_string_lossy();
    if path.contains('\'') {
        return Err(format!("The temporary text file path is unusable: {}", path));
    }
    Ok(format!("'{}'", path.replace('\\', "\\\\").replace(':', "\\:")))
}

/// Filters applied to the joined video before encoding: the output size
/// and the captions. `text_files` holds each caption's (wrapped) text:
/// drawtext reads it from a file, so no character needs escaping.
fn picture_filters(job: &ExportJob, info: &VideoInfo, segments: &[Segment], text_files: &[PathBuf]) -> Result<Vec<String>> {
    let (_, frame_h) = caption_frame(job, info);
    // Padding and line spacing take whole pixels, not expressions
    let unit = |fraction: f64| ((frame_h as f64 * fraction).round() as u32).max(1);
    let align = if drawtext_can_center() { ":text_align=C" } else { "" };
    let mut captions = Vec::new();
    for (title, file) in job.titles.iter().zip(text_files) {
        let ranges = if job.titles_on_timeline {
            if title.end - title.start > 0.001 { vec![(title.start.max(0.0), title.end)] } else { vec![] }
        } else {
            output_ranges(segments, title.start, title.end)
        };
        if title.text.trim().is_empty() || ranges.is_empty() {
            continue;
        }
        let enable = ranges.iter().map(|(a, b)| format!("between(t,{:.3},{:.3})", a, b)).collect::<Vec<_>>().join("+");
        let y = match title.position.as_str() { "top" => "h*0.06", "center" => "(h-text_h)/2", _ => "h*0.94-text_h" };
        captions.push(format!(
            "drawtext=textfile={}:expansion=none{}:fontcolor=white:fontsize=h*{}:x=(w-text_w)/2:y={}:box=1:boxcolor=black@0.55:boxborderw={}:line_spacing={}:enable='{}'",
            filter_path(file)?, align, caption_scale(&title.size), y, unit(0.012), unit(0.01), enable
        ));
    }
    let size = match job.size.as_str() {
        "original" | "" => None,
        "1080" | "720" | "480" => Some(format!("scale=-2:'min({},ih)':flags=lanczos", job.size)),
        "vertical" => Some(
            "scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1".into(),
        ),
        other => return Err(format!("Unsupported output size: {}", other)),
    };
    // Vertical: captions go on the 9:16 frame, so draw them after padding;
    // otherwise draw them at full size, then scale
    Ok(match (job.size.as_str(), size) {
        ("vertical", Some(size)) => std::iter::once(size).chain(captions).collect(),
        (_, size) => captions.into_iter().chain(size).collect(),
    })
}

/// The running export (at most one), so it can be cancelled.
#[derive(Default)]
pub struct ExportState {
    /// From the start of run_export until it returns
    running: bool,
    child: Option<Child>,
    cancelled: bool,
    /// The hidden file being written, removed on cancel/failure/shutdown
    tmp: Option<PathBuf>,
}

/// Clears the running export when run_export returns, however it returns.
struct RunningExport<'a>(&'a Mutex<ExportState>);

impl Drop for RunningExport<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.0.lock() {
            guard.running = false;
            guard.child = None;
            guard.tmp = None;
        }
    }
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

fn start_of(v: &serde_json::Value) -> f64 {
    v["start_time"].as_str().and_then(|t| t.parse().ok()).unwrap_or(0.0)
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
        audio_end: audio.and_then(stream_end),
        video_delay: (start_of(video) - start_of(&json["format"])).max(0.0),
        audio_format: audio.map(|a| {
            let rate = a["sample_rate"].as_str().and_then(|v| v.parse().ok()).unwrap_or(48000);
            // ffprobe says "unknown" for e.g. multichannel PCM; anullsrc
            // needs a real layout, and a channel count works
            let layout = match a["channel_layout"].as_str() {
                Some(l) if !l.is_empty() && l != "unknown" => l.to_string(),
                _ => a["channels"].as_u64().map(|c| format!("{}c", c)).unwrap_or_else(|| "stereo".into()),
            };
            (rate, layout)
        }),
    })
}

/// One frame at `time` as a JPEG data URL (fast seek), scaled to `height`.
pub fn frame(path: &str, time: f64, height: u32) -> Result<String> {
    // At (or within the last frame of) the end there is nothing to decode:
    // show the last frame instead
    grab(path, time, height, false)
        .or_else(|e| {
            // Usually the last frame is just before; when the video stops
            // well before the file ends (longer audio, very low frame
            // rate) look further back
            [0.25, 1.0]
                .iter()
                .filter(|_| time > 0.0)
                .find_map(|back| grab(path, (time - back).max(0.0), height, false).ok())
                .ok_or(e)
        })
}

/// `keyframe_only` decodes just the keyframe at or before `time`: many
/// times faster on recordings with long keyframe intervals, and close
/// enough for a filmstrip.
fn grab(path: &str, time: f64, height: u32, keyframe_only: bool) -> Result<String> {
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-hide_banner", "-loglevel", "error"]);
    if keyframe_only {
        cmd.args(["-skip_frame", "nokey", "-noaccurate_seek"]);
    }
    let out = cmd
        .args(["-ss", &format!("{:.3}", time.max(0.0)), "-i", path])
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
/// Frames are extracted a few at a time in parallel. A frame that can't be
/// read comes back as an empty string (a gap in the strip); it is an error
/// only when none can be read.
pub fn thumbnails(path: &str, duration: f64, count: usize, height: u32) -> Result<Vec<String>> {
    let count = count.clamp(1, 60);
    // Sample the middle of each slot; stay clear of the very end
    let times: Vec<f64> = (0..count)
        .map(|i| ((i as f64 + 0.5) / count as f64 * duration).min((duration - 0.05).max(0.0)))
        .collect();
    let workers = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).clamp(1, 4);
    let mut results: Vec<Result<String>> = Vec::with_capacity(count);
    for chunk in times.chunks(workers) {
        std::thread::scope(|scope| {
            let handles: Vec<_> = chunk.iter().map(|&t| scope.spawn(move || {
                // Keyframe-only finds nothing when the seek lands before
                // the first keyframe's timestamp (short clips): decode normally
                grab(path, t, height, true).or_else(|_| frame(path, t, height))
            })).collect();
            results.extend(handles.into_iter().map(|h| h.join().unwrap_or_else(|_| Err("frame extraction crashed".into()))));
        });
    }
    if let Some(Err(e)) = results.first().filter(|_| results.iter().all(|r| r.is_err())) {
        return Err(e.clone());
    }
    Ok(results.into_iter().map(|r| r.unwrap_or_default()).collect())
}

/// Validate and normalise the kept segments against the video length.
/// Every returned segment has a timeline position (`at`); they are sorted
/// by it and never overlap. Segments without positions are placed back to
/// back in source order.
pub fn clean_segments(segments: &[Segment], duration: f64) -> Result<Vec<Segment>> {
    let placed = segments.iter().any(|s| s.at.is_some());
    let mut segs: Vec<Segment> = segments
        .iter()
        .map(|s| Segment { start: s.start.max(0.0), end: s.end.min(duration), at: s.at.map(|a| a.max(0.0)) })
        .filter(|s| s.end - s.start >= 0.05)
        .collect();
    if placed {
        segs.sort_by(|a, b| a.at().partial_cmp(&b.at()).unwrap());
    } else {
        segs.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap());
    }
    if segs.is_empty() {
        return Err("Nothing is left to export — every part of the video has been cut".into());
    }
    // Resolve positions: missing ones follow the previous clip; overlaps move right
    let mut cursor = 0.0;
    for s in &mut segs {
        let at = if placed { s.at.unwrap_or(cursor).max(cursor) } else { cursor };
        s.at = Some(at);
        cursor = s.timeline_end();
    }
    Ok(segs)
}

/// ffmpeg arguments that export the kept segments joined together.
pub fn export_args(job: &ExportJob, info: &VideoInfo, segments: &[Segment], text_files: &[PathBuf], output: &str) -> Result<Vec<String>> {
    let audio = info.has_audio && !job.remove_audio && job.format != "gif";
    let pieces = pieces(segments);
    let n = pieces.len();
    let clips = segments.len();
    let mut args: Vec<String> = ["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let silence = |len: &str| -> Vec<String> {
        let (rate, layout) = info.audio_format.clone().unwrap_or((48000, "stereo".into()));
        vec!["-f".into(), "lavfi".into(), "-t".into(), len.into(), "-i".into(), format!("anullsrc=r={}:cl={}", rate, layout)]
    };
    // One input per kept part, opened with a seek, so ffmpeg decodes only
    // what is kept (trimming a long recording no longer decodes all of it).
    // Seeking an input that is re-encoded is frame-accurate. With many
    // parts, one decoder thread each keeps memory use bounded.
    let mut filter = String::new();
    let mut input = 0;
    for (i, piece) in pieces.iter().enumerate() {
        match piece {
            Piece::Gap(gap) => {
                // Empty timeline space: black picture (and silence)
                let len = format!("{:.3}", gap);
                args.extend(["-f".into(), "lavfi".into(), "-t".into(), len.clone(), "-i".into(), format!(
                    "color=c=black:s={}x{}:r={}",
                    info.width.max(2), info.height.max(2), (info.fps * 1000.0).round() / 1000.0
                )]);
                filter.push_str(&format!("[{}:v]setpts=PTS-STARTPTS,setsar=1[v{}];", input, i));
                if audio {
                    args.extend(silence(&len));
                    input += 1;
                    filter.push_str(&format!("[{}:a]anull[a{}];", input, i));
                }
            }
            Piece::Clip(s) => {
                let len = format!("{:.3}", s.end - s.start);
                if clips > 4 {
                    args.extend(["-threads".into(), "1".into()]);
                }
                args.extend(["-ss".into(), format!("{:.3}", s.start), "-t".into(), len.clone(), "-i".into(), job.input.clone()]);
                // Seeking keeps each stream's offset from the start of the file, so
                // reset the video to 0 and pad back any delay it had (a video that
                // starts late), keeping it in step with the audio
                let delay = (info.video_delay - s.start).max(0.0);
                let pad = if delay > 0.001 { format!(",tpad=start_duration={:.3}:start_mode=clone", delay) } else { String::new() };
                filter.push_str(&format!("[{}:v]setpts=PTS-STARTPTS{},trim=duration={},setsar=1[v{}];", input, pad, len, i));
                if audio {
                    if info.audio_end.is_some_and(|end| s.start >= end - 0.05) {
                        // No sound left in this part (the audio stopped early): an
                        // empty audio input would drop the sound from the whole
                        // export, so use silence of the same length
                        args.extend(silence(&len));
                        input += 1;
                        filter.push_str(&format!("[{}:a]anull[a{}];", input, i));
                    } else {
                        // Keep the audio's offset from the video (recordings often
                        // start the sound a little late): pad the gap with silence
                        filter.push_str(&format!("[{}:a]aresample=async=1:first_pts=0[a{}];", input, i));
                    }
                }
            }
        }
        input += 1;
    }
    for i in 0..n {
        filter.push_str(&format!("[v{}]", i));
        if audio {
            filter.push_str(&format!("[a{}]", i));
        }
    }
    filter.push_str(&format!("concat=n={}:v=1:a={}[vj]", n, audio as u8));
    if audio {
        filter.push_str("[ar]");
    }

    // Sound: the recording's own (at its track volume), mixed with the
    // audio tracks' clips, each with its volume and fades, placed at its
    // timeline position over a silent bed as long as the video
    let music: Vec<&AudioClip> = if job.format == "gif" { Vec::new() } else { job.audio_clips.iter().filter(|c| c.end - c.start > 0.01).collect() };
    let total = segments.last().map(|s| s.timeline_end()).unwrap_or(0.0);
    if audio && music.is_empty() {
        filter.push_str(&format!(";[ar]volume={:.3}[ac]", job.video_volume.unwrap_or(1.0).max(0.0)));
    } else if !music.is_empty() {
        args.extend(["-f".into(), "lavfi".into(), "-t".into(), format!("{:.3}", total), "-i".into(), "anullsrc=r=48000:cl=stereo".into()]);
        let bed = input;
        input += 1;
        let mut mix = format!("[{}:a]", bed);
        if audio {
            filter.push_str(&format!(";[ar]aresample=48000,aformat=channel_layouts=stereo,volume={:.3}[orig]", job.video_volume.unwrap_or(1.0).max(0.0)));
            mix.push_str("[orig]");
        }
        for (k, c) in music.iter().enumerate() {
            let len = c.end - c.start;
            args.extend(["-ss".into(), format!("{:.3}", c.start.max(0.0)), "-t".into(), format!("{:.3}", len), "-i".into(), c.path.clone()]);
            let mut chain = format!(
                ";[{}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,volume={:.3}",
                input, c.volume.max(0.0)
            );
            if c.fade_in > 0.01 {
                chain.push_str(&format!(",afade=t=in:st=0:d={:.3}", c.fade_in.min(len)));
            }
            if c.fade_out > 0.01 {
                let d = c.fade_out.min(len);
                chain.push_str(&format!(",afade=t=out:st={:.3}:d={:.3}", len - d, d));
            }
            let delay = (c.at.max(0.0) * 1000.0).round() as u64;
            chain.push_str(&format!(",adelay=delays={}:all=1[m{}]", delay, k));
            filter.push_str(&chain);
            mix.push_str(&format!("[m{}]", k));
            input += 1;
        }
        let inputs = 1 + audio as usize + music.len();
        filter.push_str(&format!(";{}amix=inputs={}:duration=first:normalize=0[ac]", mix, inputs));
    }
    // From here on, "audio" means the export has a sound track
    let audio = audio || !music.is_empty();
    let picture = picture_filters(job, info, segments, text_files)?;
    filter.push_str(&format!(";[vj]{}[vc]", if picture.is_empty() { "null".to_string() } else { picture.join(",") }));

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
            if audio {
                // libopus rejects many surround layouts (e.g. 5.1(side))
                filter.push_str(";[ac]aformat=channel_layouts=mono|stereo[ao]");
            }
            args.extend(["-filter_complex".into(), filter, "-map".into(), "[vo]".into()]);
            if audio {
                args.extend(["-map".into(), "[ao]".into(), "-c:a".into(), "libopus".into(), "-b:a".into(), "128k".into()]);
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

/// Each title's text in its own file for drawtext, removed when dropped.
struct TitleFiles {
    dir: Option<PathBuf>,
    paths: Vec<PathBuf>,
}

impl TitleFiles {
    /// Write each text to its own file in a new private directory under
    /// `base`. The name is random and the directory must not exist yet, so
    /// another user can't plant it (or symlinks in it) beforehand.
    fn write(base: &Path, texts: &[String]) -> Result<Self> {
        use std::os::unix::fs::DirBuilderExt;
        if texts.is_empty() {
            return Ok(Self { dir: None, paths: Vec::new() });
        }
        let fail = |e: std::io::Error| format!("Could not prepare the text overlays: {}", e);
        let dir = base.join(format!("linux-capture-titles-{}", crate::media_server::random_token().map_err(fail)?));
        std::fs::DirBuilder::new().mode(0o700).create(&dir).map_err(fail)?;
        // Owned before writing, so a failure part-way still cleans up
        let mut files = Self { dir: Some(dir.clone()), paths: Vec::new() };
        for (i, text) in texts.iter().enumerate() {
            let path = dir.join(format!("{}.txt", i));
            std::fs::write(&path, text).map_err(fail)?;
            files.paths.push(path);
        }
        Ok(files)
    }
}

impl Drop for TitleFiles {
    fn drop(&mut self) {
        if let Some(dir) = &self.dir {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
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
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.running {
            return Err("Another export is already running".into());
        }
        guard.running = true;
        guard.cancelled = false;
    }
    let _running = RunningExport(state);
    let info = probe(&job.input)?;
    let segments = clean_segments(&job.segments, info.duration)?;
    let total: f64 = segments.last().map(|s| s.timeline_end()).unwrap_or(0.0);
    if let Some(parent) = Path::new(&job.output).parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {}", parent.display(), e))?;
    }
    let tmp = temp_output(&job.output);
    // ffmpeg picks the muxer from the extension; ".exporting" has none
    let texts = TitleFiles::write(&std::env::temp_dir(), &caption_texts(job, &info))?;
    let mut args = export_args(job, &info, &segments, &texts.paths, &tmp.to_string_lossy())?;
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
        guard.tmp = Some(tmp.clone());
        if guard.cancelled {
            // Cancelled while it was starting
            let _ = child.kill();
            let _ = child.wait();
            let _ = std::fs::remove_file(&tmp);
            return Err("Export cancelled".into());
        }
        guard.child = Some(child);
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

/// Stop the running export, if any (also one that is still starting).
/// Returns whether one was running.
pub fn cancel(state: &Mutex<ExportState>) -> bool {
    let Ok(mut guard) = state.lock() else { return false };
    if !guard.running {
        return false;
    }
    guard.cancelled = true;
    if let Some(child) = guard.child.as_mut() {
        let _ = child.kill();
    }
    true
}

/// App is exiting: stop any export now and remove its partial file (the
/// export thread may not get to run its own cleanup).
pub fn shutdown(state: &Mutex<ExportState>) {
    let Ok(mut guard) = state.lock() else { return };
    guard.cancelled = true;
    if let Some(mut child) = guard.child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    if let Some(tmp) = guard.tmp.take() {
        let _ = std::fs::remove_file(tmp);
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

    /// A tiny grayscale frame (accurate seek) for comparing pictures.
    fn gray(path: &str, t: f64) -> Vec<u8> {
        let out = Command::new("ffmpeg")
            .args(["-loglevel", "error", "-i", path, "-ss", &t.to_string(), "-frames:v", "1"])
            .args(["-vf", "scale=32:24", "-pix_fmt", "gray", "-f", "rawvideo", "-"])
            .output()
            .unwrap();
        assert_eq!(out.stdout.len(), 32 * 24, "frame at {} of {}", t, path);
        out.stdout
    }

    fn mean_abs_diff(a: &[u8], b: &[u8]) -> f64 {
        a.iter().zip(b).map(|(x, y)| (*x as f64 - *y as f64).abs()).sum::<f64>() / a.len() as f64
    }

    fn ffmpeg_available() -> bool {
        Command::new("ffmpeg").arg("-version").output().is_ok()
    }

    #[test]
    fn segments_are_clamped_sorted_and_must_leave_something() {
        let segs = clean_segments(
            &[Segment { start: 4.0, end: 99.0, at: None }, Segment { start: -1.0, end: 1.0, at: None }, Segment { start: 2.0, end: 2.01, at: None }],
            6.0,
        )
        .unwrap();
        // Without positions: source order, back to back
        assert_eq!(segs, vec![Segment { start: 0.0, end: 1.0, at: Some(0.0) }, Segment { start: 4.0, end: 6.0, at: Some(1.0) }]);
        assert!(clean_segments(&[], 6.0).unwrap_err().contains("Nothing is left"));
        // With positions: timeline order (reordered clips stay reordered), gaps kept, overlaps pushed right
        let placed = clean_segments(
            &[Segment { start: 0.0, end: 2.0, at: Some(5.0) }, Segment { start: 3.0, end: 6.0, at: Some(0.0) }, Segment { start: 1.0, end: 2.0, at: Some(6.0) }],
            6.0,
        )
        .unwrap();
        assert_eq!(placed.iter().map(|s| (s.start, s.at())).collect::<Vec<_>>(), vec![(3.0, 0.0), (0.0, 5.0), (1.0, 7.0)]);
        let gaps: Vec<f64> = pieces(&placed).iter().filter_map(|p| if let Piece::Gap(g) = p { Some(*g) } else { None }).collect();
        assert_eq!(gaps, vec![2.0]);
    }

    /// Leading silence (seconds) in a file's audio
    fn leading_silence(path: &str) -> f64 {
        let out = Command::new("ffmpeg")
            .args(["-i", path, "-af", "silencedetect=n=-40dB:d=0.1", "-f", "null", "-"])
            .output()
            .unwrap();
        let log = String::from_utf8_lossy(&out.stderr);
        if !log.contains("silence_start: 0") {
            return 0.0;
        }
        log.split("silence_end: ").nth(1).and_then(|r| r.split_whitespace().next()).and_then(|v| v.parse().ok()).unwrap_or(0.0)
    }

    #[test]
    fn keeps_sound_in_sync_and_never_drops_it() {
        if !ffmpeg_available() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("lc-video-sync-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // 6 s of video; the sound starts 0.5 s late and stops at 3.5 s
        let input = dir.join("late.mp4").to_string_lossy().to_string();
        let status = Command::new("ffmpeg")
            .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=6"])
            .args(["-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-filter_complex", "[1:a]adelay=500|500[a]"])
            .args(["-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", &input])
            .status()
            .unwrap();
        assert!(status.success());
        let state = Mutex::new(ExportState::default());
        let export = |segments: Vec<Segment>, name: &str| {
            let output = dir.join(name).to_string_lossy().to_string();
            let job = ExportJob { input: input.clone(), output: output.clone(), segments, format: "mp4".into(), quality: "small".into(), remove_audio: false, ..Default::default() };
            run_export(&job, &state, |_| {}).unwrap();
            output
        };

        // Trimming only the end keeps the late start: the sound must not move earlier
        let out = export(vec![Segment { start: 0.0, end: 3.0, at: None }], "start.mp4");
        assert!((leading_silence(&out) - 0.5).abs() < 0.1, "sound moved: {}", leading_silence(&out));

        // A part with no sound left (after 3.5 s) still gets an audio track
        let out = export(vec![Segment { start: 1.0, end: 2.0, at: None }, Segment { start: 4.0, end: 5.0, at: None }], "gap.mp4");
        let info = probe(&out).unwrap();
        assert!(info.has_audio);
        assert!((info.audio_end.unwrap() - 2.0).abs() < 0.15, "audio ends at {:?}", info.audio_end);

        // Matroska/WebM keep stream durations in tags: the audio end is still known
        let mkv = dir.join("late.mkv").to_string_lossy().to_string();
        assert!(Command::new("ffmpeg").args(["-y", "-loglevel", "error", "-i", &input, "-c", "copy", &mkv]).status().unwrap().success());
        let end = probe(&mkv).unwrap().audio_end.expect("audio end from the DURATION tag");
        assert!((end - 3.5).abs() < 0.1, "mkv audio end {}", end);

        // In Matroska the DURATION tag is the end time: with audio that
        // starts late it must not be counted twice
        let offset_mkv = dir.join("offset.mkv").to_string_lossy().to_string();
        let status = Command::new("ffmpeg")
            .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=6"])
            .args(["-f", "lavfi", "-itsoffset", "0.5", "-i", "sine=frequency=440:duration=3"])
            .args(["-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", &offset_mkv])
            .status()
            .unwrap();
        assert!(status.success());
        let end = probe(&offset_mkv).unwrap().audio_end.unwrap();
        assert!((end - 3.5).abs() < 0.1, "offset mkv audio end {}", end);

        // Multichannel PCM (layout "unknown"): a silence part still exports, to MP4 and WebM
        let pcm = dir.join("pcm6.mkv").to_string_lossy().to_string();
        let status = Command::new("ffmpeg")
            .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=4"])
            .args(["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-filter_complex", "[1:a]pan=6c|c0=c0|c1=c0|c2=c0|c3=c0|c4=c0|c5=c0[a]"])
            .args(["-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", &pcm])
            .status()
            .unwrap();
        assert!(status.success());
        for format in ["mp4", "webm"] {
            let output = dir.join(format!("pcm6-out.{}", format)).to_string_lossy().to_string();
            let job = ExportJob { input: pcm.clone(), output: output.clone(), segments: vec![Segment { start: 0.5, end: 1.0, at: None }, Segment { start: 3.0, end: 3.5, at: None }], format: format.into(), quality: "small".into(), remove_audio: false, ..Default::default() };
            run_export(&job, &state, |_| {}).unwrap_or_else(|e| panic!("{}: {}", format, e));
            assert!(probe(&output).unwrap().has_audio);
        }

        // A video that starts late stays in step: output 1.6 s shows input 1.6 s
        let late_video = dir.join("late-video.mp4").to_string_lossy().to_string();
        let status = Command::new("ffmpeg")
            .args(["-y", "-loglevel", "error", "-itsoffset", "0.5", "-i", &input, "-i", &input])
            .args(["-map", "0:v", "-map", "1:a", "-c", "copy", &late_video])
            .status()
            .unwrap();
        assert!(status.success());
        assert!(probe(&late_video).unwrap().video_delay > 0.4);
        let output = dir.join("late-video-out.mp4").to_string_lossy().to_string();
        let job = ExportJob { input: late_video.clone(), output: output.clone(), segments: vec![Segment { start: 0.0, end: 3.0, at: None }], format: "mp4".into(), quality: "small".into(), remove_audio: false, ..Default::default() };
        run_export(&job, &state, |_| {}).unwrap();
        let right = mean_abs_diff(&gray(&output, 1.6), &gray(&late_video, 1.6));
        let shifted = mean_abs_diff(&gray(&output, 1.6), &gray(&late_video, 2.1));
        assert!(right < shifted / 3.0, "late video out of step ({} vs {})", right, shifted);
        assert!((probe(&output).unwrap().duration - 3.0).abs() < 0.15);

        // Cancelling before ffmpeg has started still cancels
        state.lock().unwrap().running = false;
        let output = dir.join("cancelled.mp4").to_string_lossy().to_string();
        let job = ExportJob { input: input.clone(), output: output.clone(), segments: vec![Segment { start: 0.0, end: 6.0, at: None }], format: "webm".into(), quality: "high".into(), remove_audio: false, ..Default::default() };
        std::thread::scope(|scope| {
            let run = scope.spawn(|| run_export(&job, &state, |_| {}));
            while !state.lock().unwrap().running && !run.is_finished() {
                std::thread::yield_now();
            }
            assert!(cancel(&state));
            assert_eq!(run.join().unwrap().unwrap_err(), "Export cancelled");
        });
        assert!(!Path::new(&output).exists() && !temp_output(&output).exists());
        assert!(!cancel(&state), "nothing left running");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn exports_reordered_clips_and_gaps() {
        if !ffmpeg_available() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("lc-video-order-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let input = make_test_video(&dir, true);
        let state = Mutex::new(ExportState::default());
        for format in ["mp4", "webm"] {
            let output = dir.join(format!("order.{}", format)).to_string_lossy().to_string();
            // 4–6 s first, then a 1 s gap, then 0–2 s: 5 s in all
            let job = ExportJob {
                input: input.clone(),
                output: output.clone(),
                segments: vec![Segment { start: 0.0, end: 2.0, at: Some(3.0) }, Segment { start: 4.0, end: 6.0, at: Some(0.0) }],
                format: format.into(),
                quality: "small".into(),
                ..Default::default()
            };
            run_export(&job, &state, |_| {}).unwrap_or_else(|e| panic!("{}: {}", format, e));
            let info = probe(&output).unwrap();
            assert!((info.duration - 5.0).abs() < 0.2, "{} duration {}", format, info.duration);
            assert!(info.has_audio);
            // Output 0.5 s shows source 4.5 s (the clip moved to the front)
            let moved = mean_abs_diff(&gray(&output, 0.5), &gray(&input, 4.5));
            let unmoved = mean_abs_diff(&gray(&output, 0.5), &gray(&input, 0.5));
            assert!(moved < unmoved / 3.0, "{}: reordered clip not first ({} vs {})", format, moved, unmoved);
            // The gap (2–3 s) is black
            assert!(gray(&output, 2.5).iter().all(|&p| p < 20), "{}: gap is not black", format);
            // Output 3.5 s shows source 0.5 s
            assert!(mean_abs_diff(&gray(&output, 3.5), &gray(&input, 0.5)) < 6.0, "{}: second clip wrong", format);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// (start, end) of the silent stretches in a file's audio
    fn silences(path: &str) -> Vec<(f64, f64)> {
        let out = Command::new("ffmpeg").args(["-i", path, "-af", "silencedetect=n=-40dB:d=0.2", "-f", "null", "-"]).output().unwrap();
        let log = String::from_utf8_lossy(&out.stderr);
        let num = |s: &str| s.split_whitespace().next().and_then(|v| v.trim_end_matches(|c: char| !c.is_ascii_digit()).parse::<f64>().ok());
        let starts: Vec<f64> = log.split("silence_start: ").skip(1).filter_map(num).collect();
        let ends: Vec<f64> = log.split("silence_end: ").skip(1).filter_map(num).collect();
        starts.iter().enumerate().map(|(i, s)| (*s, ends.get(i).copied().unwrap_or(f64::INFINITY))).collect()
    }

    #[test]
    fn mixes_music_with_volume_and_fades() {
        if !ffmpeg_available() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("lc-video-music-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let input = make_test_video(&dir, false); // 6 s, no sound of its own
        let music = dir.join("music.wav").to_string_lossy().to_string();
        assert!(Command::new("ffmpeg").args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=660:duration=10", &music]).status().unwrap().success());
        let info = probe_media(&music).unwrap();
        let peaks = audio_peaks(&music, 100).unwrap();
        assert_eq!(peaks.len(), 100);
        assert!(peaks.iter().all(|p| *p > 0.5), "a steady tone is loud throughout");
        assert_eq!((info.kind.as_str(), info.has_audio), ("audio", true));
        assert_eq!(probe_media(&input).unwrap().kind, "video");

        let state = Mutex::new(ExportState::default());
        let output = dir.join("music.mp4").to_string_lossy().to_string();
        let job = ExportJob {
            input: input.clone(),
            output: output.clone(),
            segments: vec![Segment { start: 0.0, end: 6.0, at: Some(0.0) }],
            format: "mp4".into(),
            quality: "small".into(),
            // 3 s of music from 4 s into the file, starting at 2 s on the timeline
            audio_clips: vec![AudioClip { path: music.clone(), start: 4.0, end: 7.0, at: 2.0, volume: 0.8, fade_in: 0.5, fade_out: 0.5 }],
            video_volume: Some(1.0),
            ..Default::default()
        };
        run_export(&job, &state, |_| {}).unwrap();
        let out = probe(&output).unwrap();
        assert!(out.has_audio, "the music gives a video without sound a sound track");
        assert!((out.duration - 6.0).abs() < 0.2);
        // Silent before 2 s and after 5 s; sound in between (fades soften the edges)
        let quiet = silences(&output);
        assert!(quiet.iter().any(|(s, e)| *s < 0.1 && (1.9..2.6).contains(e)), "silences {:?}", quiet);
        assert!(quiet.iter().any(|(s, _)| (4.4..5.2).contains(s)), "silences {:?}", quiet);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn captions_wrap_to_the_frame() {
        assert_eq!(wrap_text("one two three four", 9), "one two\nthree\nfour");
        assert_eq!(wrap_text("  keep\nmy   breaks ", 20), "keep\nmy breaks");
        assert_eq!(wrap_text("abcdefghijkl x", 5), "abcde\nfghij\nkl x");
        // A 1280×720 frame fits ~50 medium characters; a vertical frame fewer
        assert_eq!(caption_max_chars(1280, 720, "medium"), 44);
        assert!(caption_max_chars(1080, 1920, "medium") < 20);
        assert_eq!(caption_max_chars(100, 1000, "large"), 8);
    }

    #[test]
    fn caption_files_work_from_any_temp_folder() {
        if !ffmpeg_available() {
            return;
        }
        // ':' and '\' in the path must not break the filter
        let base = std::env::temp_dir().join(format!("lc a:b\\c,d;e-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let files = TitleFiles::write(&base, &["Hello".to_string()]).unwrap();
        let filter = format!("drawtext=textfile={}:expansion=none", filter_path(&files.paths[0]).unwrap());
        let out = Command::new("ffmpeg")
            .args(["-loglevel", "error", "-f", "lavfi", "-i", "color=black:s=160x90:d=0.1", "-vf", &filter, "-frames:v", "1", "-f", "null", "-"])
            .output()
            .unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        // The directory is private and removed with the files
        use std::os::unix::fs::PermissionsExt;
        let dir = files.dir.clone().unwrap();
        assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        drop(files);
        assert!(!dir.exists());
        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn titles_follow_the_cuts() {
        let segs = clean_segments(&[Segment { start: 0.0, end: 2.0, at: None }, Segment { start: 5.0, end: 8.0, at: None }], 10.0).unwrap();
        // Spans the cut: one continuous output range
        assert_eq!(output_ranges(&segs, 1.0, 6.0), vec![(1.0, 3.0)]);
        // Inside the second part: shifted by the 3 s that were removed
        assert_eq!(output_ranges(&segs, 6.0, 7.0), vec![(3.0, 4.0)]);
        // Entirely in the removed part: not shown at all
        assert!(output_ranges(&segs, 2.5, 4.5).is_empty());
        // Two separate pieces stay separate
        let segs = clean_segments(&[Segment { start: 0.0, end: 1.0, at: None }, Segment { start: 2.0, end: 3.0, at: None }, Segment { start: 4.0, end: 5.0, at: None }], 10.0).unwrap();
        assert_eq!(output_ranges(&segs, 0.5, 2.5), vec![(0.5, 1.5)]);
        assert_eq!(output_ranges(&segs, 0.5, 4.5).len(), 1);
        // A moved clip takes its captions with it
        let moved = clean_segments(&[Segment { start: 4.0, end: 6.0, at: Some(0.0) }, Segment { start: 0.0, end: 4.0, at: Some(3.0) }], 10.0).unwrap();
        assert_eq!(output_ranges(&moved, 3.0, 5.0), vec![(0.0, 1.0), (6.0, 7.0)]);
    }

    #[test]
    fn burns_in_text_and_resizes() {
        if !ffmpeg_available() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("lc-video-titles-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let input = make_test_video(&dir, true);
        let state = Mutex::new(ExportState::default());
        let export = |name: &str, format: &str, size: &str, titles: Vec<Title>| {
            let output = dir.join(name).to_string_lossy().to_string();
            let job = ExportJob {
                input: input.clone(),
                output: output.clone(),
                segments: vec![Segment { start: 0.0, end: 2.0, at: None }, Segment { start: 4.0, end: 6.0, at: None }],
                format: format.into(),
                quality: "small".into(),
                titles,
                size: size.into(),
                ..Default::default()
            };
            run_export(&job, &state, |_| {}).unwrap_or_else(|e| panic!("{}: {}", name, e));
            output
        };
        // Characters that would break a filter if passed inline
        let tricky = "It's 100% done: a\\b; [x], 'quoted'";
        let title = |position: &str| Title { text: tricky.into(), start: 0.5, end: 1.5, position: position.into(), size: "large".into() };
        let plain = export("plain.mp4", "mp4", "original", vec![]);
        let titled = export("titled.mp4", "mp4", "original", vec![title("top")]);
        // The text is in the picture while it is shown, and gone after
        assert!(mean_abs_diff(&gray(&titled, 1.0), &gray(&plain, 1.0)) > 2.0, "no text burned in");
        assert!(mean_abs_diff(&gray(&titled, 3.0), &gray(&plain, 3.0)) < 1.0, "text shown too long");
        // Every format accepts the overlay; the text files are cleaned up
        export("titled.gif", "gif", "original", vec![title("center")]);
        export("titled.webm", "webm", "original", vec![title("bottom")]);
        let leftovers = || std::fs::read_dir(std::env::temp_dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("linux-capture-titles-")).count();
        assert_eq!(leftovers(), 0, "caption text files left behind");

        // Size presets keep the aspect ratio and never upscale; vertical pads to 9:16
        let small = export("small.mp4", "mp4", "1080", vec![]);
        let info = probe(&small).unwrap();
        assert_eq!((info.width, info.height), (320, 240), "upscaled");
        let vertical = probe(&export("vertical.mp4", "mp4", "vertical", vec![])).unwrap();
        assert_eq!((vertical.width, vertical.height), (1080, 1920));
        let bad = ExportJob { input: input.clone(), output: dir.join("x.mp4").to_string_lossy().to_string(), segments: vec![Segment { start: 0.0, end: 1.0, at: None }], format: "mp4".into(), quality: "small".into(), size: "huge".into(), ..Default::default() };
        assert!(run_export(&bad, &state, |_| {}).unwrap_err().contains("Unsupported output size"));
        let _ = std::fs::remove_dir_all(&dir);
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
                segments: vec![Segment { start: 0.0, end: 1.5, at: None }, Segment { start: 3.0, end: 4.0, at: None }],
                format: format.into(),
                quality: "medium".into(),
                remove_audio,
                ..Default::default()
            };
            let mut last = 0.0;
            run_export(&job, &state, |p| last = p).unwrap_or_else(|e| panic!("{} export failed: {}", format, e));
            assert_eq!(last, 1.0);
            let out = probe(&output).unwrap();
            assert!((out.duration - 2.5).abs() < 0.25, "{}: duration {}", format, out.duration);
            assert_eq!(out.has_audio, format != "gif" && !remove_audio, "{} audio", format);
            assert!(!temp_output(&output).exists());
            if format != "gif" {
                // The join point shows the right picture: output 1.5 s = input 3.0 s
                let diff = mean_abs_diff(&gray(&output, 1.6), &gray(&input, 3.1));
                let wrong = mean_abs_diff(&gray(&output, 1.6), &gray(&input, 1.6));
                assert!(diff < wrong / 3.0, "{}: join shows the wrong frame ({} vs {})", format, diff, wrong);
            }
        }

        // Overwriting the input itself is safe: ffmpeg writes a temp file first
        let job = ExportJob {
            input: input.clone(),
            output: input.clone(),
            segments: vec![Segment { start: 1.0, end: 3.0, at: None }],
            format: "mp4".into(),
            quality: "small".into(),
            remove_audio: false,
            ..Default::default()
        };
        run_export(&job, &state, |_| {}).unwrap();
        assert!((probe(&input).unwrap().duration - 2.0).abs() < 0.25);

        assert_eq!(thumbnails(&input, 2.0, 4, 60).unwrap().len(), 4);
        assert!(frame(&input, 1.0, 60).unwrap().starts_with("data:image/jpeg;base64,/9j/"));
        // At the very end there is no frame to decode: the last one is shown
        assert!(frame(&input, 2.0, 60).is_ok());
        assert!(probe(&dir.join("missing.mp4").to_string_lossy()).unwrap_err().contains("not found"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
