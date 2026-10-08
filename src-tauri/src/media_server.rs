// Serves the videos opened in the editor to the webview over loopback HTTP.
//
// WebKitGTK plays media through GStreamer, which can only fetch http(s),
// file and blob URLs — not custom schemes such as Tauri's asset protocol —
// so the editor's <video> element loads from here instead. Only the last
// few files opened in the editor are served (the editor may keep showing
// one while asking whether to switch to the next), only on 127.0.0.1, and
// only under an unguessable per-run token. Range requests are supported so seeking works.

use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Files that can be served, by the version number in their URL, oldest
/// first; `pinned` marks the video open in the editor (never dropped)
type Served = Arc<Mutex<Vec<(u64, PathBuf, bool)>>>;
/// The editor may use many files at once (the video, music, overlays)
const KEEP: usize = 64;

pub struct MediaServer {
    port: u16,
    token: String,
    files: Served,
}

impl MediaServer {
    pub fn start() -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Could not start the video preview server: {}", e))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let token = random_token().map_err(|e| format!("Could not start the video preview server: {}", e))?;
        let files: Served = Arc::default();
        let (shared, prefix) = (files.clone(), format!("/{}/", token));
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (shared, prefix) = (shared.clone(), prefix.clone());
                std::thread::spawn(move || {
                    let _ = handle(stream, &prefix, &shared);
                });
            }
        });
        Ok(Self { port, token, files })
    }

    /// Serve the video opened in the editor and return its URL. `version`
    /// (unique per call) makes the URL change when the same file is
    /// reopened, so the webview doesn't reuse stale cached data. It stays
    /// served until another video is opened.
    pub fn serve(&self, path: &Path, version: u64) -> String {
        let mut files = self.files.lock().unwrap();
        for entry in files.iter_mut() {
            entry.2 = false;
        }
        files.push((version, path.to_path_buf(), true));
        Self::trim(&mut files);
        self.url(path, version)
    }

    /// Serve a file used in the editor (music, an overlay). A file already
    /// served keeps its URL, so importing it again doesn't use up a place
    /// (and the older URLs, still used by the editor, keep working).
    pub fn share(&self, path: &Path, version: u64) -> String {
        let mut files = self.files.lock().unwrap();
        if let Some(i) = files.iter().position(|(_, p, pinned)| p == path && !pinned) {
            // Most recently used last, so it is dropped last
            let entry = files.remove(i);
            let url = self.url(path, entry.0);
            files.push(entry);
            return url;
        }
        files.push((version, path.to_path_buf(), false));
        Self::trim(&mut files);
        self.url(path, version)
    }

    /// Drop the least recently used files beyond KEEP, never the open video.
    fn trim(files: &mut Vec<(u64, PathBuf, bool)>) {
        while files.len() > KEEP {
            match files.iter().position(|(_, _, pinned)| !pinned) {
                Some(i) => { files.remove(i); }
                None => break,
            }
        }
    }

    fn url(&self, path: &Path, version: u64) -> String {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        format!("http://127.0.0.1:{}/{}/{}/{}", self.port, self.token, version, percent_encode(&name))
    }
}

/// 128 random bits as hex, from the OS.
pub fn random_token() -> std::io::Result<String> {
    let mut bytes = [0u8; 16];
    File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    Ok(bytes.iter().map(|b| format!("{:02x}", b)).collect())
}

fn percent_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{:02X}", b),
        })
        .collect()
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("mp4") | Some("m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        Some("mov") => "video/quicktime",
        Some("avi") => "video/x-msvideo",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("ogg") | Some("oga") => "audio/ogg",
        Some("opus") => "audio/opus",
        Some("flac") => "audio/flac",
        Some("m4a") | Some("aac") => "audio/mp4",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        _ => "application/octet-stream",
    }
}

/// Parse "bytes=START-END" / "bytes=START-" / "bytes=-SUFFIX" into an
/// inclusive range within a file of `len` bytes.
fn parse_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let spec = value.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (start, end) = spec.split_once('-')?;
    let (start, end) = match (start.trim(), end.trim()) {
        ("", suffix) => {
            let n: u64 = suffix.parse().ok()?;
            (len.saturating_sub(n), len.checked_sub(1)?)
        }
        (s, "") => (s.parse().ok()?, len.checked_sub(1)?),
        (s, e) => (s.parse().ok()?, e.parse::<u64>().ok()?.min(len.checked_sub(1)?)),
    };
    (start <= end && end < len).then_some((start, end))
}

fn handle(stream: TcpStream, prefix: &str, files: &Mutex<Vec<(u64, PathBuf, bool)>>) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut out = stream;
    let mut request_line = String::new();
    reader.read_line(&mut request_line)?;
    let mut range = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range = Some(value.trim().to_string());
            }
        }
    }

    let mut parts = request_line.split_whitespace();
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let status = |out: &mut TcpStream, code: &str| {
        write!(out, "HTTP/1.1 {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", code)
    };
    if method != "GET" && method != "HEAD" {
        return status(&mut out, "405 Method Not Allowed");
    }
    // /<token>/<version>/<name>
    let version = target.strip_prefix(prefix).and_then(|rest| rest.split('/').next()).and_then(|v| v.parse::<u64>().ok());
    let path = match version.and_then(|v| files.lock().unwrap().iter().find(|(n, _, _)| *n == v).map(|(_, p, _)| p.clone())) {
        Some(p) => p,
        None => return status(&mut out, "404 Not Found"),
    };
    let mut f = match File::open(&path) {
        Ok(f) => f,
        Err(_) => return status(&mut out, "404 Not Found"),
    };
    let len = f.metadata()?.len();

    let (code, start, end) = match range.as_deref() {
        None => ("200 OK", 0, len.saturating_sub(1)),
        Some(r) => match parse_range(r, len) {
            Some((s, e)) => ("206 Partial Content", s, e),
            None => {
                return write!(out, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", len);
            }
        },
    };
    let body_len = if len == 0 { 0 } else { end - start + 1 };
    let mut head = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n",
        code, content_type(&path), body_len
    );
    if code.starts_with("206") {
        head.push_str(&format!("Content-Range: bytes {}-{}/{}\r\n", start, end, len));
    }
    head.push_str("\r\n");
    out.write_all(head.as_bytes())?;
    if method == "HEAD" || body_len == 0 {
        return Ok(());
    }
    f.seek(SeekFrom::Start(start))?;
    // The player closes the connection when it seeks elsewhere; that error is expected
    std::io::copy(&mut f.take(body_len), &mut out)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_byte_ranges() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=90-500", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=5-2", 100), None);
        assert_eq!(parse_range("items=0-1", 100), None);
    }

    #[test]
    fn serves_only_the_open_file_with_ranges() {
        let dir = std::env::temp_dir().join(format!("lc-media-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("clip one.mp4");
        std::fs::write(&path, (0u8..100).collect::<Vec<_>>()).unwrap();
        let server = MediaServer::start().unwrap();
        let url = server.serve(&path, 1);
        assert!(url.ends_with("/1/clip%20one.mp4"));
        let target = url.trim_start_matches(&format!("http://127.0.0.1:{}", server.port)).to_string();

        let get = |target: &str, extra: &str| {
            let mut s = TcpStream::connect(("127.0.0.1", server.port)).unwrap();
            write!(s, "GET {} HTTP/1.1\r\nHost: x\r\n{}\r\n", target, extra).unwrap();
            let mut buf = Vec::new();
            s.read_to_end(&mut buf).unwrap();
            buf
        };
        let full = get(&target, "");
        assert!(full.starts_with(b"HTTP/1.1 200 OK"));
        assert!(full.ends_with(&(0u8..100).collect::<Vec<_>>()));

        let part = get(&target, "Range: bytes=10-14\r\n");
        let text = String::from_utf8_lossy(&part);
        assert!(text.starts_with("HTTP/1.1 206"));
        assert!(text.contains("Content-Range: bytes 10-14/100"));
        assert!(part.ends_with(&[10, 11, 12, 13, 14]));

        // Wrong token → nothing
        assert!(get("/nope/1/clip%20one.mp4", "").starts_with(b"HTTP/1.1 404"));

        // Earlier files stay available for a while, then are dropped
        for v in 2..=KEEP as u64 {
            server.serve(&path, v);
        }
        assert!(get(&target, "").starts_with(b"HTTP/1.1 200"));
        server.serve(&path, KEEP as u64 + 1);
        assert!(get(&target, "").starts_with(b"HTTP/1.1 404"));

        // Files used in the editor: the same file keeps its URL, and however
        // many are added, the open video is never dropped
        let open = server.serve(&path, 1000);
        let music = dir.join("song.mp3");
        std::fs::write(&music, b"x").unwrap();
        let first = server.share(&music, 2000);
        assert_eq!(server.share(&music, 2001), first);
        for v in 0..(2 * KEEP as u64) {
            let other = dir.join(format!("{}.png", v));
            std::fs::write(&other, b"x").unwrap();
            server.share(&other, 3000 + v);
        }
        let path_of = |url: &str| url.trim_start_matches(&format!("http://127.0.0.1:{}", server.port)).to_string();
        assert!(get(&path_of(&open), "").starts_with(b"HTTP/1.1 200"), "the open video was dropped");
        assert!(get(&path_of(&first), "").starts_with(b"HTTP/1.1 404"), "old imports are dropped");
        assert_eq!(server.files.lock().unwrap().len(), KEEP);
        std::fs::remove_dir_all(&dir).ok();
    }
}
