//! Op dispatch, mirroring native/Sources/OSDNative/Router.swift. Input ops are in router_input.rs.

use super::apps::{self, ResolvedApp};
use super::args::{int_of, str_of, Req};
use super::capture::{self, Captured, Gpu};
use super::ocr::Ocr;
use super::uia::{self, Uia};
use super::shared::{self, Frame, GATE};
use super::{display, encode, focus, geom, quit, screen, session};
use crate::elevated;
use crate::error::{OpError, OpResult};
use serde_json::{json, Map, Value};
use std::time::Duration;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, ShowWindow, SC_RESTORE, SW_SHOWNOACTIVATE, WM_SYSCOMMAND};

pub struct Router {
    pub(super) uia: Option<Uia>,
    gpu: Option<Gpu>,
    ocr: Ocr,
}

fn ok(pairs: Value) -> OpResult {
    match pairs {
        Value::Object(m) => Ok(m),
        _ => Ok(Map::new()),
    }
}

impl Router {
    pub fn new() -> Router {
        Router { uia: Uia::new().map_err(|e| session::log(&format!("UIA: {e}"))).ok(), gpu: None, ocr: Ocr::new() }
    }

    pub fn handle(&mut self, req: &Req) -> OpResult {
        let op = str_of(req, "op").ok_or_else(|| OpError::InvalidArgs("missing op".into()))?;
        match op {
            "ping" | "health" => return self.health(),
            "reset" => return self.reset(req),
            _ => {}
        }
        if !session::interactive() {
            return Err(OpError::Permission("no-desktop".into()));
        }
        // These take no app, or never launch it (no apps::resolve).
        match op {
            "display" => return screen::reply(req),
            "windows" => {
                let procs: std::collections::HashMap<u32, String> = apps::processes().into_iter().collect();
                let list: Vec<Value> = geom::on_screen_windows(&procs)
                    .into_iter()
                    .map(|(app, title)| json!({ "app": app, "title": title }))
                    .collect();
                return ok(json!({ "windows": list }));
            }
            "pid" => return quit::pid(str_of(req, "app").unwrap_or("")),
            "quit" => {
                let raw = str_of(req, "app").unwrap_or("");
                let pid = apps::find_running(raw).ok().flatten().map(|a| a.pid);
                let out = quit::quit(raw, int_of(req, "timeout_ms").unwrap_or(5000))?;
                if out.get("state").and_then(Value::as_str) == Some("quit") {
                    if let Some(p) = pid {
                        shared::forget_frames(Some(p));
                    }
                }
                return Ok(out);
            }
            _ => {}
        }
        let raw = str_of(req, "app").unwrap_or("");
        let bind = req.get("bind").and_then(|b| Some((b.get("window")?.as_i64()?, b.get("pid")?.as_u64()? as u32)));
        let mut app = match bind {
            Some((id, pid)) => apps::resolve_bound(raw, id, pid)?,
            None => apps::resolve(raw)?,
        };
        let mut out = match op {
            "ax" => {
                self.check_integrity(&app)?;
                // Another window of the app by title: no binding, no element store (apps::titled_window).
                if let Some(t) = str_of(req, "window").filter(|t| !t.is_empty()) {
                    return ok(json!({ "text": self.uia()?.look(apps::titled_window(&app, t)?, &app.image)? }));
                }
                let text = self.uia()?.dump(&app)?;
                ok(json!({ "text": text }))
            }
            "frame" => self.frame(&mut app, req),
            "hash" => {
                let cap = self.capture(&mut app)?;
                ok(json!({ "hash": cap.image.hash() }))
            }
            "window" => {
                let h = unminimize(&mut app)?;
                let r = geom::frame_rect(h);
                ok(json!({ "x": r.left, "y": r.top, "width": r.right - r.left, "height": r.bottom - r.top, "windowId": geom::hwnd_id(h) }))
            }
            "element" => self.element(&app, req),
            // Where typed text would go: the service refuses to type into a password box (src/secrets/field.js).
            "typetarget" => {
                let (found, secure, role) = self.uia()?.focus(&app)?;
                ok(json!({ "found": found, "secure": secure, "role": role }))
            }
            "click" | "drag" | "scroll" | "type" | "key" => {
                self.check_integrity(&app)?;
                self.input(op, &app, req)
            }
            _ => Err(OpError::InvalidArgs(format!("unknown op: {op}"))),
        }?;
        if app.focus_taken {
            out.insert("focusTaken".into(), Value::Bool(true));
        }
        // The window later ops of this run name with `bind` (src/executor/native/bind.js).
        if let Some(b) = matches!(op, "ax" | "frame" | "window").then(|| app.bound.or_else(|| app.hwnd.and_then(geom::base_window))).flatten() {
            out.insert("bound".into(), json!({ "window": geom::hwnd_id(b), "pid": geom::owner_pid(b) }));
            let wins: Vec<Value> = apps::same_kind_windows(b, &app.image).into_iter().map(|(w, p)| json!({ "window": w, "pid": p, "title": geom::title(geom::hwnd_from(w)) })).collect();
            out.insert("windows".into(), Value::Array(wins));
        }
        Ok(out)
    }

    fn health(&self) -> OpResult {
        let own = session::own_integrity();
        ok(json!({
            "pid": std::process::id(),
            "platform": "win32",
            "interactive": session::interactive(),
            "session": session::session_id(),
            "integrity": session::integrity_name(own),
            "uia": self.uia.is_some(),
            "display": display::state(),
            "version": env!("CARGO_PKG_VERSION"),
            "concurrent": true,
        }))
    }

    /// End of a request: drops the window bindings of `app` only when it names one (requests on
    /// other apps may still run), else of every app. Never launches the app. Element indices stay
    /// valid until the next `ax` of that app; those of apps that quit go.
    fn reset(&mut self, req: &Req) -> OpResult {
        crate::input::reset();
        match str_of(req, "app").filter(|a| !a.is_empty()) {
            Some(a) => {
                if let Ok(Some(app)) = apps::find_running(a) {
                    shared::forget_frames(Some(app.pid));
                }
            }
            None => shared::forget_frames(None),
        }
        let alive: std::collections::HashSet<u32> = apps::processes().into_iter().map(|(p, _)| p).collect();
        Uia::prune(|pid| alive.contains(&pid));
        Ok(Map::new())
    }

    pub(super) fn uia(&mut self) -> Result<&mut Uia, OpError> {
        if self.uia.is_none() {
            self.uia = Some(Uia::new()?);
        }
        Ok(self.uia.as_mut().unwrap())
    }

    /// UIPI: a medium-integrity helper cannot drive an elevated window.
    fn check_integrity(&self, app: &ResolvedApp) -> Result<(), OpError> {
        match session::integrity_of(app.pid) {
            Some(r) if r <= session::own_integrity() => Ok(()),
            _ => Err(OpError::Permission(format!("elevated ({})", app.image))),
        }
    }

    fn gpu(&mut self) -> Option<&Gpu> {
        if self.gpu.is_none() {
            self.gpu = Gpu::new().map_err(|e| session::log(&format!("GPU: {e}"))).ok();
        }
        self.gpu.as_ref()
    }

    fn capture(&mut self, app: &mut ResolvedApp) -> Result<Captured, OpError> {
        let h = unminimize(app)?;
        capture::capture(self.gpu(), h)
    }

    /// An elevated window to look at, not to drive (elevated.rs): its own picture, or the reason there is none.
    fn capture_elevated(&mut self, app: &ResolvedApp, h: HWND) -> Result<Captured, String> {
        let r = geom::frame_rect(h);
        let (left, top, right, bottom) = elevated::inner((r.left, r.top, r.right, r.bottom));
        let inside = RECT { left, top, right, bottom };
        match elevated::no_picture(&app.image, &geom::title(h), geom::minimized(h), (r.right - r.left, r.bottom - r.top), geom::displays_under(inside)) {
            Some(why) => Err(why.into()),
            None => capture::capture_window_only(self.gpu(), h).map_err(|e| e.to_string()),
        }
    }

    fn frame(&mut self, app: &mut ResolvedApp, req: &Req) -> OpResult {
        let elevated = self.check_integrity(app);
        let h = main(app)?;
        let cap = match &elevated {
            Err(e) => self.capture_elevated(app, h).map_err(|why| {
                session::log(&format!("no picture of {}: {why}", app.image));
                e.clone()
            })?,
            Ok(()) => self.capture(app)?,
        };
        let elevated = elevated.is_err();
        let (w, hgt) = (cap.image.width, cap.image.height);
        if !elevated {
            shared::lock(&shared::shared().frames).insert(h.0 as isize, Frame { pid: app.pid, size: (w as f64, hgt as f64) });
        }
        let r = cap.frame;
        if req.get("stream").and_then(Value::as_bool) == Some(true) {
            return encode::live_reply(&cap.image, cap.method, req);
        }
        let mut out = ok(json!({
            "png": cap.image.png_base64()?,
            "width": w,
            "height": hgt,
            "scale": geom::dpi_scale(h),
            "capture": cap.method,
            "elevated": elevated,
            "window": { "x": r.left, "y": r.top, "width": r.right - r.left, "height": r.bottom - r.top, "id": geom::hwnd_id(h) },
        }))?;
        if cap.blank {
            out.insert("blank".into(), Value::Bool(true));
        }
        if req.get("ocr").and_then(Value::as_bool) == Some(true) {
            out.insert("text".into(), Value::Array(self.ocr.recognize(&cap.image)?));
        }
        Ok(out)
    }

    fn element(&mut self, app: &ResolvedApp, req: &Req) -> OpResult {
        let uia = self.uia()?;
        let el = if let Some(i) = int_of(req, "index") {
            uia.element(app.pid, i)?
        } else if let Some(w) = req.get("want").and_then(Value::as_object) {
            uia.find(app.pid, w.get("id").and_then(Value::as_str), w.get("text").and_then(Value::as_str))?
        } else {
            return Err(OpError::InvalidArgs("element requires index or want".into()));
        };
        let (x, y, label) = uia::centre(&el)?;
        ok(json!({ "x": x, "y": y, "label": label }))
    }
}

pub(super) fn main(app: &ResolvedApp) -> Result<HWND, OpError> {
    app.hwnd.ok_or_else(|| OpError::NotFound(format!("no window for {}", app.image)))
}

/// Apps that need a real restore (`SC_RESTORE`, which activates): Windows 11 Notepad started
/// minimized shows an empty editor after `SW_SHOWNOACTIVATE` until it is restored for real.
/// Founder decision: restore it for real, give the focus back and report `focusTaken`.
const RESTORE_FOR_REAL: &[&str] = &["notepad.exe"];

/// A minimized window has no frame on screen: restore it without activating it (contract,
/// "What app names") and give it a moment to lay out. Some apps (Notepad) take the foreground
/// on restore anyway: the previous foreground and focus are given back and the reply says
/// `focusTaken`.
fn unminimize(app: &mut ResolvedApp) -> Result<HWND, OpError> {
    let h = main(app)?;
    if !geom::minimized(h) {
        return Ok(h);
    }
    // A restore may take the foreground: no other request may record or restore focus meanwhile.
    let _alone = GATE.exclusive();
    if !geom::minimized(h) {
        return Ok(h);
    }
    let before = focus::snapshot();
    let real = RESTORE_FOR_REAL.contains(&app.image.as_str());
    unsafe {
        if real {
            let _ = PostMessageW(Some(h), WM_SYSCOMMAND, WPARAM(SC_RESTORE as usize), LPARAM(0));
        } else {
            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
        }
    }
    std::thread::sleep(Duration::from_millis(if real { 800 } else { 250 }));
    // The app may take the foreground late, after its first restore was undone: try a few times.
    // An elevated previous foreground cannot be given back from normal integrity (measured).
    for _ in 0..4 {
        if focus::snapshot().foreground == before.foreground {
            return Ok(h);
        }
        app.focus_taken = true;
        focus::restore(&before);
        std::thread::sleep(Duration::from_millis(150));
    }
    if focus::snapshot().foreground != before.foreground {
        session::log(&format!("unminimize {}: foreground {} not given back", app.image, before.foreground));
    }
    Ok(h)
}
