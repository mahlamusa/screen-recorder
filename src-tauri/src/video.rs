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

/// A video's picture size as shown: videos recorded rotated (phones) are
/// turned upright when decoded, so their width and height swap.
fn display_size(video: &serde_json::Value) -> (u32, u32) {
    let (w, h) = (video["width"].as_u64().unwrap_or(0) as u32, video["height"].as_u64().unwrap_or(0) as u32);
    let rotation = video["side_data_list"]
        .as_array()
        .and_then(|list| list.iter().find_map(|d| d["rotation"].as_f64()))
        .or_else(|| video["tags"]["rotate"].as_str().and_then(|r| r.parse().ok()))
        .unwrap_or(0.0);
    if (rotation.round() as i64).rem_euclid(180) == 90 { (h, w) } else { (w, h) }
}

/// The length of a file with none in its header (written as a stream):
/// the end of its last packet, read without decoding. Reading every packet
/// of a long file takes seconds, so only the first stream is read and the
/// result is kept for the file (as long as it isn't modified).
fn packet_end(path: &str) -> Option<f64> {
    use std::collections::HashMap;
    use std::time::SystemTime;
    static KNOWN: std::sync::OnceLock<Mutex<HashMap<(String, SystemTime), f64>>> = std::sync::OnceLock::new();
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok()?;
    let key = (path.to_string(), modified);
    if let Some(&end) = KNOWN.get_or_init(Default::default).lock().ok()?.get(&key) {
        return Some(end);
    }
    let out = Command::new("ffprobe")
        .args(["-v", "error", "-select_streams", "0", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", path])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    let end = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let mut parts = line.split(',');
            let pts: f64 = parts.next()?.trim().parse().ok()?;
            let len: f64 = parts.next().and_then(|d| d.trim().parse().ok()).unwrap_or(0.0);
            Some(pts + len)
        })
        .fold(None, |end: Option<f64>, t| Some(end.map_or(t, |e| e.max(t))))
        .filter(|&end| end > 0.0)?;
    KNOWN.get_or_init(Default::default).lock().ok()?.insert(key, end);
    Some(end)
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
    /// Captions burned into the picture (timeline times)
    #[serde(default)]
    pub titles: Vec<Title>,
    /// Music and other sounds on the audio tracks
    #[serde(default)]
    pub audio_clips: Vec<AudioClip>,
    /// Videos and pictures shown over the recording, bottom layer first
    #[serde(default)]
    pub overlays: Vec<Overlay>,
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

fn format_is_image(json: &serde_json::Value) -> bool {
    let format = json["format"]["format_name"].as_str().unwrap_or("");
    format.contains("image2") || format.contains("_pipe")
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
    let audio = streams.iter().find(|s| s["codec_type"] == "audio");
    // Files written as a stream (e.g. browser recordings) have no length
    // in their header: use the streams'
    let duration = json["format"]["duration"]
        .as_str()
        .and_then(|d| d.parse::<f64>().ok())
        .or_else(|| video.and_then(stream_end))
        .or_else(|| audio.and_then(stream_end))
        .or_else(|| if format_is_image(&json) { None } else { packet_end(path) })
        .unwrap_or(0.0);
    let format = json["format"]["format_name"].as_str().unwrap_or("");
    let frames = video.and_then(|v| v["nb_frames"].as_str()).and_then(|n| n.parse::<u64>().ok());
    // A picture: an image format, or a single frame (a still GIF)
    let still = video.is_some()
        && (format_is_image(&json) || frames == Some(1) || (format == "gif" && duration < 0.2));
    let kind = match (video, has_audio) {
        (Some(_), _) if still => "image",
        (Some(_), _) => "video",
        (None, true) => "audio",
        (None, false) => return Err("This file has no sound or picture the editor can use".into()),
    };
    if kind != "image" && duration <= 0.0 {
        return Err("The file's length could not be determined (it may be incomplete)".into());
    }
    let (width, height) = video.map(display_size).unwrap_or((0, 0));
    if kind != "audio" && (width == 0 || height == 0) {
        return Err("This picture can't be read (animated WebP isn't supported — use a GIF, PNG or video instead)".into());
    }
    Ok(MediaInfo { path: path.to_string(), kind: kind.into(), duration: if kind == "image" { 0.0 } else { duration }, width, height, has_audio })
}

/// A video or picture shown over the recording (picture-in-picture): the
/// part `start`–`end` of the file at `path` (a picture: shown that long),
/// placed at timeline time `at`, `width`×`height` pixels centred on (`x`, `y`)
/// of the output frame.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Overlay {
    pub path: String,
    /// video | image
    pub kind: String,
    pub start: f64,
    pub end: f64,
    pub at: f64,
    pub x: f64,
    pub y: f64,
    pub width: u32,
    pub height: u32,
}

/// A caption, drawn by the editor as a PNG for the output frame (so the
/// export looks exactly like the preview), shown from `start` to `end`
/// (timeline seconds) with an animation in and out.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Title {
    /// The PNG, as a data: URL or plain base64
    pub image: String,
    pub start: f64,
    pub end: f64,
    /// Where the image's centre goes, in pixels of the output frame
    pub x: f64,
    pub y: f64,
    /// none | fade | slide-up | slide-down | slide-left | slide-right | pop | reveal
    #[serde(default)]
    pub anim_in: String,
    #[serde(default)]
    pub anim_out: String,
    /// Seconds each animation takes (at most half the caption's length)
    #[serde(default)]
    pub anim_duration: f64,
}

/// The output size filter: none (original), a smaller height, or the
/// video centred on a 1080×1920 frame (vertical).
fn size_filter(job: &ExportJob) -> Result<Option<String>> {
    Ok(match job.size.as_str() {
        "original" | "" => None,
        "1080" | "720" | "480" => Some(format!("scale=-2:'min({},ih)':flags=lanczos", job.size)),
        "vertical" => Some(
            "scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1".into(),
        ),
        other => return Err(format!("Unsupported output size: {}", other)),
    })
}

const ANIMATIONS: [&str; 8] = ["none", "fade", "slide-up", "slide-down", "slide-left", "slide-right", "pop", "reveal"];

/// The filters for one caption: the chain applied to its (looped) image,
/// and the overlay that places it on the picture. Animations mirror
/// animationAt in src/utils/textStyle.js: `p` goes 0→1 over the animation
/// (in) and 1→0 (out); slides move by 10% (sideways) or 8% (up/down) of
/// the frame with an ease-out, pop grows from half size, reveal wipes
/// left to right, and all but reveal fade.
pub fn caption_filters(title: &Title) -> (String, String) {
    let (start, end) = (title.start.max(0.0), title.end);
    let d = title.anim_duration.min((end - start) / 2.0).max(0.0);
    let kind = |k: &str| if d > 0.001 && ANIMATIONS.contains(&k) { k.to_string() } else { "none".to_string() };
    // Progress of the animation in and out at time `t` (an expression variable)
    let progress = |t: &str, out: bool| {
        if out { format!("clip(({:.3}-{})/{:.3},0,1)", end, t, d) } else { format!("clip(({}-{:.3})/{:.3},0,1)", t, start, d) }
    };
    let parts = [(kind(&title.anim_in), false), (kind(&title.anim_out), true)];
    let mut chain = format!("setpts=PTS-STARTPTS+{:.3}/TB,format=rgba", start);
    let (mut dx, mut dy, mut scale, mut reveal) = (String::new(), String::new(), Vec::new(), Vec::new());
    for (k, out) in &parts {
        let rest = format!("pow(1-{},3)", progress("t", *out)); // 1 - ease-out
        match k.as_str() {
            "slide-up" => dy.push_str(&format!("+0.08*main_h*{}", rest)),
            "slide-down" => dy.push_str(&format!("-0.08*main_h*{}", rest)),
            "slide-left" => dx.push_str(&format!("+0.1*main_w*{}", rest)),
            "slide-right" => dx.push_str(&format!("-0.1*main_w*{}", rest)),
            "pop" => scale.push(format!("(1-0.5*{})", rest)),
            // geq calls the time T
            "reveal" => reveal.push(progress("T", *out)),
            _ => {}
        }
    }
    if !reveal.is_empty() {
        let shown = reveal.iter().fold(String::from("1"), |acc, r| format!("min({},{})", acc, r));
        chain.push_str(&format!(",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*lte(X,W*{})'", shown));
    }
    if !scale.is_empty() {
        let s = scale.join("*");
        chain.push_str(&format!(",scale=w='max(1,iw*{s})':h='max(1,ih*{s})':eval=frame"));
    }
    let fades = |k: &str| !matches!(k, "none" | "reveal");
    if fades(&parts[0].0) {
        chain.push_str(&format!(",fade=t=in:st={:.3}:d={:.3}:alpha=1", start, d));
    }
    if fades(&parts[1].0) {
        chain.push_str(&format!(",fade=t=out:st={:.3}:d={:.3}:alpha=1", end - d, d));
    }
    let overlay = format!(
        "overlay=x='{:.1}-overlay_w/2{}':y='{:.1}-overlay_h/2{}':eval=frame:eof_action=pass",
        title.x, dx, title.y, dy
    );
    (chain, overlay)
}

/// Decode a caption's PNG (a data: URL or plain base64).
fn caption_png(title: &Title) -> Result<Vec<u8>> {
    use base64::Engine;
    let data = title.image.split_once("base64,").map(|(_, d)| d).unwrap_or(&title.image);
    let png = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|e| format!("A caption's picture is damaged ({}) — edit the caption and try again", e))?;
    if !png.starts_with(b"\x89PNG") {
        return Err("A caption's picture is not a PNG — edit the caption and try again".into());
    }
    Ok(png)
}

/// The captions that are exported: shown for some time, with a picture.
fn shown_titles(job: &ExportJob) -> Vec<&Title> {
    job.titles.iter().filter(|t| t.end - t.start.max(0.0) > 0.01 && !t.image.is_empty()).collect()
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
        .or_else(|| stream_end(video))
        .or_else(|| packet_end(path))
        .unwrap_or(0.0);
    if duration <= 0.0 {
        return Err("The video's length could not be determined (the file may be incomplete or still being written)".into());
    }
    let (width, height) = display_size(video);
    Ok(VideoInfo {
        path: path.to_string(),
        duration,
        width,
        height,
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
pub fn export_args(job: &ExportJob, info: &VideoInfo, segments: &[Segment], caption_files: &[PathBuf], output: &str) -> Result<Vec<String>> {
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
    // Every piece gets the same even size (concat needs equal sizes; lavfi
    // rounds odd sizes down)
    let even = |v: u32| (v - v % 2).max(2);
    let (w, h) = (even(info.width), even(info.height));
    for (i, piece) in pieces.iter().enumerate() {
        match piece {
            Piece::Gap(gap) => {
                // Empty timeline space: black picture (and silence)
                let len = format!("{:.3}", gap);
                args.extend(["-f".into(), "lavfi".into(), "-t".into(), len.clone(), "-i".into(), format!(
                    "color=c=black:s={}x{}:r={}",
                    w, h, (info.fps * 1000.0).round() / 1000.0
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
                filter.push_str(&format!("[{}:v]setpts=PTS-STARTPTS{},trim=duration={},scale={}:{},setsar=1[v{}];", input, pad, len, w, h, i));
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
    // "Remove audio" makes the export silent (music too)
    let music: Vec<&AudioClip> = if job.format == "gif" || job.remove_audio { Vec::new() } else { job.audio_clips.iter().filter(|c| c.end - c.start > 0.01).collect() };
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
    // Picture: the output size and the captions. Captions are drawn for the
    // output frame: on the 9:16 frame for vertical exports (so after
    // padding), otherwise at the video's size (so before scaling)
    let size = size_filter(job)?;
    let vertical = job.size == "vertical";
    let mut picture = String::from("[vj]");
    if let (true, Some(size)) = (vertical, &size) {
        filter.push_str(&format!(";[vj]{}[vf]", size));
        picture = "[vf]".into();
    }
    let fps = format!("{:.3}", (info.fps * 1000.0).round() / 1000.0);
    // Videos and pictures, bottom layer first, under the captions
    for (k, o) in job.overlays.iter().filter(|o| o.end - o.start > 0.01).enumerate() {
        let len = format!("{:.3}", o.end - o.start);
        if o.kind == "image" {
            args.extend(["-loop".into(), "1".into(), "-framerate".into(), fps.clone(), "-t".into(), len, "-i".into(), o.path.clone()]);
        } else {
            args.extend(["-ss".into(), format!("{:.3}", o.start.max(0.0)), "-t".into(), len, "-i".into(), o.path.clone()]);
        }
        let (w, h) = (o.width.max(2), o.height.max(2));
        filter.push_str(&format!(
            ";[{}:v]setpts=PTS-STARTPTS+{:.3}/TB,scale={}:{}:flags=lanczos,setsar=1,format=rgba[ov{}];{}[ov{}]overlay=x={}:y={}:eof_action=pass[po{}]",
            input, o.at.max(0.0), w, h, k, picture, k,
            (o.x - w as f64 / 2.0).round() as i64, (o.y - h as f64 / 2.0).round() as i64, k
        ));
        picture = format!("[po{}]", k);
        input += 1;
    }
    for (k, (title, file)) in shown_titles(job).into_iter().zip(caption_files).enumerate() {
        // The image, repeated for as long as the caption is shown
        let len = format!("{:.3}", title.end - title.start.max(0.0));
        args.extend(["-loop".into(), "1".into(), "-framerate".into(), fps.clone(), "-t".into(), len, "-i".into(), file.to_string_lossy().to_string()]);
        let (chain, overlay) = caption_filters(title);
        filter.push_str(&format!(";[{}:v]{}[t{}];{}[t{}]{}[o{}]", input, chain, k, picture, k, overlay, k));
        picture = format!("[o{}]", k);
        input += 1;
    }
    match (vertical, size) {
        (false, Some(size)) => filter.push_str(&format!(";{}{}[vc]", picture, size)),
        _ => filter.push_str(&format!(";{}null[vc]", picture)),
    }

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

/// Each caption's picture in its own file for ffmpeg, removed when dropped.
struct TitleFiles {
    dir: Option<PathBuf>,
    paths: Vec<PathBuf>,
}

impl TitleFiles {
    /// Write each picture to its own file in a new private directory under
    /// `base`. The name is random and the directory must not exist yet, so
    /// another user can't plant it (or symlinks in it) beforehand.
    fn write(base: &Path, images: &[Vec<u8>]) -> Result<Self> {
        use std::os::unix::fs::DirBuilderExt;
        if images.is_empty() {
            return Ok(Self { dir: None, paths: Vec::new() });
        }
        let fail = |e: std::io::Error| format!("Could not prepare the captions: {}", e);
        let dir = base.join(format!("linux-capture-titles-{}", crate::media_server::random_token().map_err(fail)?));
        std::fs::DirBuilder::new().mode(0o700).create(&dir).map_err(fail)?;
        // Owned before writing, so a failure part-way still cleans up
        let mut files = Self { dir: Some(dir.clone()), paths: Vec::new() };
        for (i, image) in images.iter().enumerate() {
            let path = dir.join(format!("{}.png", i));
            std::fs::write(&path, image).map_err(fail)?;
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
    let pngs = shown_titles(job).into_iter().map(caption_png).collect::<Result<Vec<_>>>()?;
    let captions = TitleFiles::write(&std::env::temp_dir(), &pngs)?;
    let mut args = export_args(job, &info, &segments, &captions.paths, &tmp.to_string_lossy())?;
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
    fn odd_rotated_streamed_and_still_files() {
        if !ffmpeg_available() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("lc-video-odd-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let make = |name: &str, args: &[&str]| {
            let path = dir.join(name).to_string_lossy().to_string();
            let status = Command::new("ffmpeg").args(["-y", "-loglevel", "error"]).args(args).arg(&path).status().unwrap();
            assert!(status.success(), "{}", name);
            path
        };
        let state = Mutex::new(ExportState::default());
        let export_with_gap = |input: &str, name: &str| {
            let output = dir.join(name).to_string_lossy().to_string();
            let job = ExportJob {
                input: input.into(), output: output.clone(), format: "mp4".into(), quality: "small".into(),
                segments: vec![Segment { start: 0.0, end: 1.0, at: Some(0.5) }, Segment { start: 2.0, end: 3.0, at: Some(2.0) }],
                ..Default::default()
            };
            run_export(&job, &state, |_| {}).unwrap_or_else(|e| panic!("{}: {}", name, e));
            probe(&output).unwrap()
        };
        // An odd frame size, with gaps (black of the same, even, size)
        let odd = make("odd.mp4", &["-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=4", "-vf", "scale=321:241", "-pix_fmt", "yuv444p"]);
        assert_eq!((probe(&odd).unwrap().width, probe(&odd).unwrap().height), (321, 241));
        let out = export_with_gap(&odd, "odd-out.mp4");
        assert_eq!((out.width, out.height), (320, 240));
        // A phone video recorded sideways: shown (and exported) upright
        let plain = make("plain.mp4", &["-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=4", "-pix_fmt", "yuv420p"]);
        let rotated = make("rotated.mp4", &["-display_rotation", "90", "-i", &plain, "-c", "copy"]);
        assert_eq!((probe(&rotated).unwrap().width, probe(&rotated).unwrap().height), (240, 320));
        assert_eq!(probe_media(&rotated).unwrap().width, 240);
        let out = export_with_gap(&rotated, "rotated-out.mp4");
        assert_eq!((out.width, out.height), (240, 320));
        // A WebM written as a stream has no length in its header
        let streamed = dir.join("streamed.webm").to_string_lossy().to_string();
        let ffmpeg = Command::new("ffmpeg")
            .args(["-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25:duration=2", "-c:v", "libvpx", "-f", "webm", "-"])
            .output()
            .unwrap();
        std::fs::write(&streamed, ffmpeg.stdout).unwrap();
        let info = probe_media(&streamed).unwrap();
        assert_eq!(info.kind, "video");
        assert!((info.duration - 2.0).abs() < 0.2, "{}", info.duration);
        // A still GIF is a picture
        let gif = make("still.gif", &["-f", "lavfi", "-i", "color=red:s=64x32", "-frames:v", "1"]);
        let info = probe_media(&gif).unwrap();
        assert_eq!((info.kind.as_str(), info.width, info.height), ("image", 64, 32));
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

    /// A w×h PNG of one colour, as a data: URL like the editor sends.
    fn png_data_url(dir: &Path, w: u32, h: u32) -> String {
        use base64::Engine;
        let path = dir.join(format!("caption-{}x{}.png", w, h));
        let status = Command::new("ffmpeg")
            .args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", &format!("color=white:s={}x{}", w, h), "-frames:v", "1"])
            .arg(&path)
            .status()
            .unwrap();
        assert!(status.success());
        format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(std::fs::read(&path).unwrap()))
    }

    #[test]
    fn caption_animations_become_filters() {
        let title = |a: &str, b: &str| Title { image: String::new(), start: 1.0, end: 3.0, x: 100.0, y: 50.0, anim_in: a.into(), anim_out: b.into(), anim_duration: 0.5 };
        let (chain, overlay) = caption_filters(&title("none", "none"));
        assert_eq!(chain, "setpts=PTS-STARTPTS+1.000/TB,format=rgba");
        assert_eq!(overlay, "overlay=x='100.0-overlay_w/2':y='50.0-overlay_h/2':eval=frame:eof_action=pass");
        let (chain, _) = caption_filters(&title("fade", "fade"));
        assert!(chain.ends_with(",fade=t=in:st=1.000:d=0.500:alpha=1,fade=t=out:st=2.500:d=0.500:alpha=1"), "{}", chain);
        let (chain, overlay) = caption_filters(&title("slide-up", "slide-left"));
        assert!(overlay.contains("y='50.0-overlay_h/2+0.08*main_h*pow(1-clip((t-1.000)/0.500,0,1),3)'"), "{}", overlay);
        assert!(overlay.contains("+0.1*main_w*pow(1-clip((3.000-t)/0.500,0,1),3)"), "{}", overlay);
        assert!(chain.contains("fade=t=in") && chain.contains("fade=t=out"));
        let (chain, _) = caption_filters(&title("pop", "reveal"));
        assert!(chain.contains(",scale=w='max(1,iw*(1-0.5*pow(1-clip((t-1.000)/0.500,0,1),3)))'"), "{}", chain);
        assert!(chain.contains("lte(X,W*min(1,clip((3.000-T)/0.500,0,1)))"), "{}", chain);
        assert!(!chain.contains("fade=t=out"), "reveal doesn't fade");
        // Unknown animations and zero durations are ignored
        let (chain, _) = caption_filters(&Title { anim_duration: 0.0, ..title("pop", "fade") });
        assert_eq!(chain, "setpts=PTS-STARTPTS+1.000/TB,format=rgba");
        let (chain, _) = caption_filters(&title("spin';x", "none"));
        assert_eq!(chain, "setpts=PTS-STARTPTS+1.000/TB,format=rgba");
        // A short caption gets shorter animations (half its length at most)
        let (chain, _) = caption_filters(&Title { end: 1.4, ..title("fade", "none") });
        assert!(chain.contains("d=0.200"), "{}", chain);
    }

    #[test]
    fn caption_pictures_are_checked_and_cleaned_up() {
        let bad = Title { image: "data:image/png;base64,@@@".into(), ..Default::default() };
        assert!(caption_png(&bad).unwrap_err().contains("damaged"));
        let not_png = Title { image: "aGVsbG8=".into(), ..Default::default() };
        assert!(caption_png(&not_png).unwrap_err().contains("not a PNG"));
        let base = std::env::temp_dir().join(format!("lc a:b\\c,d;e-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let files = TitleFiles::write(&base, &[b"\x89PNG".to_vec()]).unwrap();
        // The directory is private and removed with the files
        use std::os::unix::fs::PermissionsExt;
        let dir = files.dir.clone().unwrap();
        assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        drop(files);
        assert!(!dir.exists());
        std::fs::remove_dir_all(&base).ok();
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
        // A white box, centred on the frame, from 0.5 s to 1.5 s, popping in
        let image = png_data_url(&dir, 120, 60);
        let title = |anim: &str| Title { image: image.clone(), start: 0.5, end: 1.5, x: 160.0, y: 120.0, anim_in: anim.into(), anim_out: "fade".into(), anim_duration: 0.4 };
        let plain = export("plain.mp4", "mp4", "original", vec![]);
        let titled = export("titled.mp4", "mp4", "original", vec![title("pop")]);
        // The caption is in the picture while it is shown, and gone after
        let shown = mean_abs_diff(&gray(&titled, 1.0), &gray(&plain, 1.0));
        assert!(shown > 2.0, "no caption burned in");
        assert!(mean_abs_diff(&gray(&titled, 0.3), &gray(&plain, 0.3)) < 1.0, "caption shown too early");
        assert!(mean_abs_diff(&gray(&titled, 3.0), &gray(&plain, 3.0)) < 1.0, "caption shown too long");
        // Half-way through popping in, it is smaller and fainter
        let popping = mean_abs_diff(&gray(&titled, 0.62), &gray(&plain, 0.62));
        assert!(popping > 0.1 && popping < shown * 0.8, "not animated: {} vs {}", popping, shown);
        // Every format and animation works; the pictures are cleaned up
        export("titled.gif", "gif", "original", vec![title("reveal")]);
        export("titled.webm", "webm", "original", vec![title("slide-left"), title("slide-up")]);
        export("vertical-titled.mp4", "mp4", "vertical", vec![title("fade")]);
        let leftovers = || std::fs::read_dir(std::env::temp_dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("linux-capture-titles-")).count();
        assert_eq!(leftovers(), 0, "caption pictures left behind");

        // Videos and pictures over the recording: a white picture in the
        // top-left quarter from 0.5 s to 1.5 s, under a copy of the video
        // itself (shown 2.5–3.5 s) in the bottom-right quarter
        png_data_url(&dir, 120, 60);
        let picture = dir.join("caption-120x60.png").to_string_lossy().to_string();
        let overlays = vec![
            Overlay { path: picture, kind: "image".into(), start: 0.0, end: 1.0, at: 0.5, x: 80.0, y: 60.0, width: 160, height: 120 },
            Overlay { path: input.clone(), kind: "video".into(), start: 4.0, end: 5.0, at: 2.5, x: 240.0, y: 180.0, width: 160, height: 120 },
        ];
        let output = dir.join("overlays.mp4").to_string_lossy().to_string();
        let job = ExportJob {
            input: input.clone(), output: output.clone(), format: "mp4".into(), quality: "small".into(), overlays,
            segments: vec![Segment { start: 0.0, end: 2.0, at: None }, Segment { start: 4.0, end: 6.0, at: None }],
            ..Default::default()
        };
        run_export(&job, &state, |_| {}).unwrap();
        // gray() frames are 32×24: the top-left quarter is columns 0–15 of rows 0–11
        let quarter = |frame: &[u8], right: bool, bottom: bool| -> Vec<u8> {
            (0..12).flat_map(|r| { let row = r + if bottom { 12 } else { 0 }; let col = if right { 16 } else { 0 }; frame[row * 32 + col..row * 32 + col + 16].to_vec() }).collect()
        };
        let white = gray(&output, 1.0);
        assert!(quarter(&white, false, false).iter().all(|&v| v > 230), "picture not shown: {:?}", quarter(&white, false, false));
        assert!(mean_abs_diff(&quarter(&white, true, true), &quarter(&gray(&plain, 1.0), true, true)) < 2.0, "the rest is the recording");
        assert!(mean_abs_diff(&gray(&output, 0.3), &gray(&plain, 0.3)) < 1.0, "picture shown too early");
        assert!(mean_abs_diff(&gray(&output, 1.8), &gray(&plain, 1.8)) < 1.0, "picture shown too long");
        let pip = mean_abs_diff(&quarter(&gray(&output, 3.0), true, true), &quarter(&gray(&plain, 3.0), true, true));
        assert!(pip > 5.0, "video overlay not shown ({})", pip);
        assert!(mean_abs_diff(&gray(&output, 3.8), &gray(&plain, 3.8)) < 1.0, "video overlay shown too long");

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
