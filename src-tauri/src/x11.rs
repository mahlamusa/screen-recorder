//! Direct X11 access for picking and capturing windows and monitors.
//!
//! Replaces parsing `wmctrl` / `xrandr` / `xdpyinfo` output, which gave
//! window positions offset by the window-manager frame and could not bring
//! a window to the front. Everything here talks EWMH/RandR to the server.

use std::time::{Duration, Instant};

use serde::Serialize;
use x11rb::connection::Connection;
use x11rb::protocol::randr::ConnectionExt as _;
use x11rb::protocol::xproto::{
    Atom, AtomEnum, ClientMessageEvent, ConfigureWindowAux, ConnectionExt as _, EventMask, MapState,
    StackMode, Window,
};
use x11rb::rust_connection::RustConnection;

type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Rect {
    fn right(&self) -> i32 {
        self.x + self.width as i32
    }
    fn bottom(&self) -> i32 {
        self.y + self.height as i32
    }

    /// The part of `self` inside `bounds`, or None if they don't overlap.
    pub fn intersect(&self, bounds: &Rect) -> Option<Rect> {
        let x = self.x.max(bounds.x);
        let y = self.y.max(bounds.y);
        let r = self.right().min(bounds.right());
        let b = self.bottom().min(bounds.bottom());
        (r > x && b > y).then(|| Rect { x, y, width: (r - x) as u32, height: (b - y) as u32 })
    }

    pub fn contains_point(&self, px: i32, py: i32) -> bool {
        px >= self.x && px < self.right() && py >= self.y && py < self.bottom()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Monitor {
    pub id: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Icon {
    pub width: u32,
    pub height: u32,
    /// Base64 of width*height RGBA bytes
    pub rgba: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowEntry {
    pub id: u32,
    pub title: String,
    pub app: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    /// Workspace number (None = sticky / unknown)
    pub desktop: Option<u32>,
    pub on_current_desktop: bool,
    pub minimized: bool,
    pub focused: bool,
    pub icon: Option<Icon>,
}

struct Atoms {
    client_list_stacking: Atom,
    client_list: Atom,
    net_wm_name: Atom,
    utf8_string: Atom,
    net_wm_desktop: Atom,
    net_current_desktop: Atom,
    net_wm_state: Atom,
    state_hidden: Atom,
    state_above: Atom,
    window_type: Atom,
    type_normal: Atom,
    type_dialog: Atom,
    net_wm_icon: Atom,
    net_active_window: Atom,
    net_wm_pid: Atom,
}

struct X {
    conn: RustConnection,
    root: Window,
    root_rect: Rect,
    atoms: Atoms,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    format!("X11 error: {}", e)
}

impl X {
    fn connect() -> Result<Self> {
        let (conn, screen_num) = x11rb::connect(None).map_err(|e| {
            format!(
                "Could not connect to the X display ({}). Screen capture needs an X11 session.",
                e
            )
        })?;
        let screen = &conn.setup().roots[screen_num];
        let root = screen.root;
        let root_rect = Rect { x: 0, y: 0, width: screen.width_in_pixels as u32, height: screen.height_in_pixels as u32 };
        let atom = |name: &str| -> Result<Atom> {
            Ok(conn.intern_atom(false, name.as_bytes()).map_err(err)?.reply().map_err(err)?.atom)
        };
        let atoms = Atoms {
            client_list_stacking: atom("_NET_CLIENT_LIST_STACKING")?,
            client_list: atom("_NET_CLIENT_LIST")?,
            net_wm_name: atom("_NET_WM_NAME")?,
            utf8_string: atom("UTF8_STRING")?,
            net_wm_desktop: atom("_NET_WM_DESKTOP")?,
            net_current_desktop: atom("_NET_CURRENT_DESKTOP")?,
            net_wm_state: atom("_NET_WM_STATE")?,
            state_hidden: atom("_NET_WM_STATE_HIDDEN")?,
            state_above: atom("_NET_WM_STATE_ABOVE")?,
            window_type: atom("_NET_WM_WINDOW_TYPE")?,
            type_normal: atom("_NET_WM_WINDOW_TYPE_NORMAL")?,
            type_dialog: atom("_NET_WM_WINDOW_TYPE_DIALOG")?,
            net_wm_icon: atom("_NET_WM_ICON")?,
            net_active_window: atom("_NET_ACTIVE_WINDOW")?,
            net_wm_pid: atom("_NET_WM_PID")?,
        };
        Ok(X { conn, root, root_rect, atoms })
    }

    fn prop32(&self, win: Window, prop: Atom) -> Vec<u32> {
        self.conn
            .get_property(false, win, prop, AtomEnum::ANY, 0, u32::MAX / 4)
            .ok()
            .and_then(|c| c.reply().ok())
            .and_then(|r| r.value32().map(|v| v.collect()))
            .unwrap_or_default()
    }

    fn prop_string(&self, win: Window, prop: Atom, ty: Atom) -> Option<String> {
        let reply = self.conn.get_property(false, win, prop, ty, 0, 4096).ok()?.reply().ok()?;
        (!reply.value.is_empty()).then(|| String::from_utf8_lossy(&reply.value).trim_end_matches('\0').to_string())
    }

    /// Managed windows, bottom-most first (so the last entry is on top).
    fn stacking(&self) -> Vec<Window> {
        let list = self.prop32(self.root, self.atoms.client_list_stacking);
        if list.is_empty() {
            self.prop32(self.root, self.atoms.client_list)
        } else {
            list
        }
    }

    fn title(&self, win: Window) -> String {
        self.prop_string(win, self.atoms.net_wm_name, self.atoms.utf8_string)
            .or_else(|| self.prop_string(win, AtomEnum::WM_NAME.into(), AtomEnum::ANY.into()))
            .unwrap_or_default()
    }

    /// Human-readable application name from WM_CLASS ("instance\0Class\0").
    fn app(&self, win: Window) -> String {
        self.prop_string(win, AtomEnum::WM_CLASS.into(), AtomEnum::STRING.into())
            .map(|c| c.split('\0').filter(|s| !s.is_empty()).last().unwrap_or("").to_string())
            .unwrap_or_default()
    }

    /// Client-area geometry in root (absolute) coordinates, excluding the
    /// window manager's frame and title bar.
    fn geometry(&self, win: Window) -> Result<Rect> {
        let geo = self.conn.get_geometry(win).map_err(err)?.reply().map_err(|_| "The window no longer exists".to_string())?;
        let pos = self
            .conn
            .translate_coordinates(win, self.root, 0, 0)
            .map_err(err)?
            .reply()
            .map_err(|_| "The window no longer exists".to_string())?;
        Ok(Rect { x: pos.dst_x as i32, y: pos.dst_y as i32, width: geo.width as u32, height: geo.height as u32 })
    }

    fn is_viewable(&self, win: Window) -> bool {
        self.conn
            .get_window_attributes(win)
            .ok()
            .and_then(|c| c.reply().ok())
            .map(|a| a.map_state == MapState::VIEWABLE)
            .unwrap_or(false)
    }

    fn states(&self, win: Window) -> Vec<u32> {
        self.prop32(win, self.atoms.net_wm_state)
    }

    fn current_desktop(&self) -> Option<u32> {
        self.prop32(self.root, self.atoms.net_current_desktop).first().copied()
    }

    fn desktop_of(&self, win: Window) -> Option<u32> {
        self.prop32(win, self.atoms.net_wm_desktop).first().copied().filter(|d| *d != 0xFFFF_FFFF)
    }

    fn is_pickable_type(&self, win: Window) -> bool {
        let types = self.prop32(win, self.atoms.window_type);
        types.is_empty() || types.iter().any(|t| *t == self.atoms.type_normal || *t == self.atoms.type_dialog)
    }

    fn send_root_message(&self, win: Window, message: Atom, data: [u32; 5]) -> Result<()> {
        let event = ClientMessageEvent::new(32, win, message, data);
        self.conn
            .send_event(
                false,
                self.root,
                EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY,
                event,
            )
            .map_err(err)?;
        self.conn.flush().map_err(err)
    }

    fn icon(&self, win: Window) -> Option<Icon> {
        pick_icon(&self.prop32(win, self.atoms.net_wm_icon), 64)
    }
}

/// Pick the icon closest to (and preferably not smaller than) `target` px
/// from a _NET_WM_ICON value ([w, h, w*h ARGB pixels] repeated) and return
/// it as RGBA, box-downscaled to at most `target`.
pub fn pick_icon(data: &[u32], target: u32) -> Option<Icon> {
    let mut best: Option<(u32, u32, &[u32])> = None;
    let mut i = 0;
    while i + 2 <= data.len() {
        let (w, h) = (data[i], data[i + 1]);
        let len = (w as usize).checked_mul(h as usize)?;
        if w == 0 || h == 0 || i + 2 + len > data.len() {
            break;
        }
        let pixels = &data[i + 2..i + 2 + len];
        let better = match best {
            None => true,
            Some((bw, _, _)) => {
                if bw < target { w > bw } else { w >= target && w < bw }
            }
        };
        if better {
            best = Some((w, h, pixels));
        }
        i += 2 + len;
    }
    let (w, h, pixels) = best?;
    let scale = (w.max(h) as f32 / target as f32).max(1.0).ceil() as u32;
    let (ow, oh) = (w / scale, h / scale);
    let mut rgba = Vec::with_capacity((ow * oh * 4) as usize);
    for oy in 0..oh {
        for ox in 0..ow {
            let (mut a, mut r, mut g, mut b) = (0u32, 0u32, 0u32, 0u32);
            for dy in 0..scale {
                for dx in 0..scale {
                    let p = pixels[((oy * scale + dy) * w + ox * scale + dx) as usize];
                    a += p >> 24;
                    r += (p >> 16) & 0xff;
                    g += (p >> 8) & 0xff;
                    b += p & 0xff;
                }
            }
            let n = scale * scale;
            rgba.extend_from_slice(&[(r / n) as u8, (g / n) as u8, (b / n) as u8, (a / n) as u8]);
        }
    }
    Some(Icon { width: ow, height: oh, rgba: base64(&rgba) })
}

pub fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

// ── Public API ───────────────────────────────────────────────────────────────

/// Size of the whole X screen (all monitors).
pub fn screen_rect() -> Result<Rect> {
    Ok(X::connect()?.root_rect)
}

/// Connected monitors (RandR 1.5, as `xrandr --listmonitors`), falling back
/// to the whole X screen.
pub fn monitors() -> Result<Vec<Monitor>> {
    let x = X::connect()?;
    let mut list = vec![];
    if let Ok(reply) = x.conn.randr_get_monitors(x.root, true).map_err(err).and_then(|c| c.reply().map_err(err)) {
        for m in reply.monitors {
            let name = x
                .conn
                .get_atom_name(m.name)
                .ok()
                .and_then(|c| c.reply().ok())
                .map(|r| String::from_utf8_lossy(&r.name).to_string())
                .unwrap_or_else(|| "Monitor".into());
            if m.width == 0 || m.height == 0 {
                continue;
            }
            list.push(Monitor {
                id: name.clone(),
                name,
                x: m.x as i32,
                y: m.y as i32,
                width: m.width as u32,
                height: m.height as u32,
                primary: m.primary,
            });
        }
    }
    // Drop pseudo-monitors that span two or more real ones (e.g. an automatic
    // monitor for a combined output) — "All Screens" already covers that
    let rects: Vec<Rect> = list.iter().map(|m| Rect { x: m.x, y: m.y, width: m.width, height: m.height }).collect();
    let spans = |r: &Rect| rects.iter().filter(|o| *o != r && o.intersect(r) == Some(**o)).count() >= 2;
    list = list.into_iter().zip(rects.iter()).filter(|(_, r)| !spans(r)).map(|(m, _)| m).collect();
    if list.is_empty() {
        let r = x.root_rect;
        list.push(Monitor { id: "screen".into(), name: "Screen".into(), x: r.x, y: r.y, width: r.width, height: r.height, primary: true });
    }
    // Primary first, then left-to-right
    list.sort_by_key(|m| (!m.primary, m.x, m.y));
    Ok(list)
}

/// The monitor containing a point (e.g. the centre of the captured area).
pub fn monitor_at(px: i32, py: i32) -> Option<Monitor> {
    let list = monitors().ok()?;
    list.iter()
        .find(|m| Rect { x: m.x, y: m.y, width: m.width, height: m.height }.contains_point(px, py))
        .or(list.first())
        .cloned()
}

/// Top-level application windows the user can pick, top-most first.
/// Our own windows and panels/docks/desktop are excluded.
pub fn list_windows() -> Result<Vec<WindowEntry>> {
    let x = X::connect()?;
    let stack = x.stacking();
    if stack.is_empty() {
        return Err("No window list available — a window manager with EWMH support (most desktops) is required to capture windows".into());
    }
    let own_pid = std::process::id();
    let current = x.current_desktop();
    let active = x.prop32(x.root, x.atoms.net_active_window).first().copied();
    let mut out = vec![];
    for &win in stack.iter().rev() {
        if x.prop32(win, x.atoms.net_wm_pid).first() == Some(&own_pid) || !x.is_pickable_type(win) {
            continue;
        }
        let Ok(rect) = x.geometry(win) else { continue };
        if rect.width < 50 || rect.height < 50 {
            continue;
        }
        let title = x.title(win);
        if title.is_empty() {
            continue;
        }
        let desktop = x.desktop_of(win);
        out.push(WindowEntry {
            id: win,
            app: x.app(win),
            title,
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            on_current_desktop: desktop.is_none() || desktop == current,
            desktop,
            minimized: x.states(win).contains(&x.atoms.state_hidden),
            focused: active == Some(win),
            icon: x.icon(win),
        });
    }
    Ok(out)
}

/// Bring a window to the front: switch to its workspace, restore it if
/// minimised, raise and focus it — then wait until it really is the
/// top-most managed window. Returns its current client-area geometry,
/// clipped to the screen, and whether it was confirmed on top.
pub fn activate_window(win: Window) -> Result<(Rect, bool)> {
    let x = X::connect()?;
    if !x.stacking().contains(&win) {
        return Err("The selected window has been closed. Pick another window under Capture Area.".into());
    }
    if let (Some(target), Some(current)) = (x.desktop_of(win), x.current_desktop()) {
        if target != current {
            x.send_root_message(x.root, x.atoms.net_current_desktop, [target, 0, 0, 0, 0])?;
        }
    }
    // source indication 2 = pager/taskbar: WMs honour it without focus-stealing prevention
    x.send_root_message(win, x.atoms.net_active_window, [2, 0, 0, 0, 0])?;
    let _ = x.conn.configure_window(win, &ConfigureWindowAux::new().stack_mode(StackMode::ABOVE));
    let _ = x.conn.flush();

    let deadline = Instant::now() + Duration::from_millis(1500);
    let mut on_top = false;
    while Instant::now() < deadline {
        if x.is_viewable(win) && x.stacking().last() == Some(&win) {
            on_top = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    // Give the window a moment to repaint after being raised/restored
    std::thread::sleep(Duration::from_millis(if on_top { 150 } else { 50 }));

    let rect = x.geometry(win)?;
    let visible = rect
        .intersect(&x.root_rect)
        .ok_or("The selected window is completely off-screen. Move it onto a screen and try again.")?;
    Ok((visible, on_top))
}

/// Keep a window above others (so nothing covers it while recording).
/// Returns true if the state was changed (and should be reverted later).
pub fn set_keep_above(win: Window, above: bool) -> Result<bool> {
    let x = X::connect()?;
    let already = x.states(win).contains(&x.atoms.state_above);
    if already == above {
        return Ok(false);
    }
    // _NET_WM_STATE: action 1 = add, 0 = remove; source 2 = pager
    x.send_root_message(win, x.atoms.net_wm_state, [above as u32, x.atoms.state_above, 0, 2, 0])?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rect_intersection_clips_to_the_screen() {
        let screen = Rect { x: 0, y: 0, width: 1920, height: 1080 };
        let partly_off = Rect { x: -100, y: 1000, width: 400, height: 300 };
        assert_eq!(partly_off.intersect(&screen), Some(Rect { x: 0, y: 1000, width: 300, height: 80 }));
        let off = Rect { x: 2000, y: 0, width: 100, height: 100 };
        assert_eq!(off.intersect(&screen), None);
    }

    #[test]
    fn picks_the_icon_nearest_the_target_and_downscales() {
        // 16x16 (red) then 128x128 (green): with target 64 the 128 icon is
        // chosen and box-scaled to 64x64
        let mut data = vec![16, 16];
        data.extend(std::iter::repeat(0xFFFF0000).take(256));
        data.extend([128, 128]);
        data.extend(std::iter::repeat(0xFF00FF00).take(128 * 128));
        let icon = pick_icon(&data, 64).unwrap();
        assert_eq!((icon.width, icon.height), (64, 64));
        assert!(icon.rgba.starts_with("AP8A/w")); // RGBA 00 FF 00 FF
        // Only a small icon available → used as-is
        let icon = pick_icon(&data[..2 + 256], 64).unwrap();
        assert_eq!((icon.width, icon.height), (16, 16));
        // Truncated data is ignored rather than panicking
        assert!(pick_icon(&[64, 64, 1, 2, 3], 64).is_none());
    }

    /// Runs against a real X server with a window manager (see the CI /
    /// manual e2e setup): `cargo test -- --ignored x11_live`.
    #[test]
    #[ignore]
    fn x11_live_activation_raises_a_covered_window() {
        // The window manager and the test windows start in the background
        // (scripts/test-x11.sh): on a slow machine they may not be up yet
        let mut windows = list_windows();
        for _ in 0..75 {
            if windows.as_ref().is_ok_and(|w| w.len() >= 3) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
            windows = list_windows();
        }
        let windows = windows.expect("window list");
        for w in &windows {
            eprintln!("{:#x} {:?} app={:?} {}x{}+{}+{} desk={:?} focused={}", w.id, w.title, w.app, w.width, w.height, w.x, w.y, w.desktop, w.focused);
        }
        // The bottom-most window is covered by the others: activating it
        // must put it on top and report its exact client geometry.
        let bottom = windows.last().expect("at least one window");
        let (rect, on_top) = activate_window(bottom.id).expect("activate");
        assert!(on_top, "window was not raised to the top");
        assert_eq!((rect.width, rect.height), (bottom.width, bottom.height));
        let after = list_windows().unwrap();
        assert_eq!(after.first().map(|w| w.id), Some(bottom.id), "activated window should be top-most");
        eprintln!("monitors: {:?}", monitors().unwrap());
    }

    /// Defines two side-by-side monitors on a connection kept open for the
    /// test (Xvfb drops monitors when the defining client disconnects), then
    /// checks monitors() and monitor_at() see them.
    #[test]
    #[ignore]
    fn x11_live_monitors_are_read_from_randr() {
        use x11rb::protocol::randr::MonitorInfo;
        let x = X::connect().unwrap();
        let half = x.root_rect.width / 2;
        for (i, name) in ["LEFT", "RIGHT"].iter().enumerate() {
            let atom = x.conn.intern_atom(false, name.as_bytes()).unwrap().reply().unwrap().atom;
            let info = MonitorInfo {
                name: atom, primary: i == 1, automatic: false,
                x: (i as u32 * half) as i16, y: 0,
                width: half as u16, height: x.root_rect.height as u16,
                width_in_millimeters: 500, height_in_millimeters: 280, outputs: vec![],
            };
            x.conn.randr_set_monitor(x.root, info).unwrap().check().unwrap();
        }
        let list = monitors().unwrap();
        eprintln!("monitors: {:?}", list);
        assert_eq!(list.len(), 2);
        assert_eq!((list[0].name.as_str(), list[0].x, list[0].primary), ("RIGHT", half as i32, true), "primary listed first");
        assert_eq!(monitor_at(10, 10).unwrap().name, "LEFT");
        assert_eq!(monitor_at(half as i32 + 10, 10).unwrap().name, "RIGHT");
    }

    #[test]
    fn base64_matches_the_standard_alphabet() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }
}
