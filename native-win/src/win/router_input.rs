//! Input ops: resolve the target window, element and frame size, call the input module, and
//! enforce the focus invariant around it.

use super::apps::ResolvedApp;
use super::args::{int_of, mods_of, num_of, point, point_of, size_of, str_of, text_of, Req};
use super::router::{main, Router};
use super::shared::{lock, shared, GATE};
use super::{focus, geom};
use crate::error::{OpError, OpResult};
use crate::input::{self, Win};
use serde_json::Value;

impl Router {
    /// The window the request's pixels were measured on: `window` (an HWND of this app) when
    /// given, else the app's main window; its frame size from `size`, else the last frame.
    fn target(&self, app: &ResolvedApp, req: &Req) -> Result<(Win, Option<(f64, f64)>), OpError> {
        let h = match int_of(req, "window") {
            Some(id) => {
                let h = geom::hwnd_from(id);
                if !geom::is_window(h) || geom::owner_pid(h) != app.pid {
                    return Err(OpError::NotFound(format!("window {id} is gone")));
                }
                h
            }
            None => main(app)?,
        };
        let r = geom::frame_rect(h);
        let win = Win { hwnd: h.0 as isize, pid: app.pid, rect: (r.left, r.top, r.right - r.left, r.bottom - r.top), image: app.image.clone() };
        let size = size_of(req).or_else(|| lock(&shared().frames).get(&win.hwnd).map(|f| f.size));
        Ok((win, size))
    }

    /// One gesture at a time per process (two plans on one app alternate whole), and background
    /// input shares the gate with other apps' input; brief focus takes it alone from inside
    /// (input/brief_focus.rs). Lock order: the process, then the gate (lanes.rs).
    pub(super) fn input(&mut self, op: &str, app: &ResolvedApp, req: &Req) -> OpResult {
        shared().gestures.with(&app.pid, || {
            let _gate = GATE.shared();
            crate::cancel::check()?;
            self.input_held(op, app, req)
        })
    }

    fn input_held(&mut self, op: &str, app: &ResolvedApp, req: &Req) -> OpResult {
        let (win, size) = self.target(app, req)?;
        let h = geom::hwnd_from(win.hwnd as i64);
        let before = focus::snapshot();
        // Another document of the app is the one it works in: input would land there, so this one is made the working
        // one first, and the input is refused when that does not take (active_doc.rs).
        let (mut switched, mut took) = (false, false);
        if let Some(active) = super::active_doc::other_active(h) {
            // Background input never takes the front: with the app in front the switch stays inside it, behind another
            // app it changes no foreground at all (active_doc.rs). Should the front move anyway, it goes back at once.
            let in_front = geom::owner_pid(geom::hwnd_from(before.foreground as i64)) == app.pid;
            let ok = if in_front { super::active_doc::switch_to(h) } else { super::active_doc::switch_behind(h, active) };
            if !in_front && focus::same_owner(focus::snapshot().foreground, win.hwnd) {
                focus::restore_from(&before, win.hwnd);
                took = true;
            }
            if !ok {
                return Err(OpError::NeedsFocus(super::active_doc::refusal(h, active, &app.image)));
            }
            switched = true;
            super::active_doc::settle(h);
            if !super::active_doc::worked_in(h) {
                return Err(OpError::NeedsFocus(super::active_doc::refusal(h, active, &app.image)));
            }
        }
        crate::cancel::check()?;
        let result = self.run_input(op, app, req, &win, size);
        let after = focus::snapshot();
        let mut out = result.map_err(OpError::from)?;
        let changed = before.diff(&after);
        // A switch inside an app already in front leaves the document worked in at the front: giving the front back
        // to the other document would make the app work there again before it has taken the input posted here.
        let kept = switched && geom::owner_pid(geom::hwnd_from(before.foreground as i64)) == app.pid;
        if took {
            out.insert("focusTaken".into(), Value::Bool(true));
        }
        if switched {
            out.insert("document".into(), Value::String(format!("made \"{}\" the window {} works in", geom::title(h), app.image)));
        }
        // A dialog the input opened in the target app goes back too; another app the user switched to stays.
        if changed.contains(&"foreground") && focus::same_owner(after.foreground, win.hwnd) && !out.contains_key("focusTaken") && !kept {
            focus::restore_from(&before, win.hwnd);
            out.insert("focusTaken".into(), Value::Bool(true));
        }
        if !changed.is_empty() {
            super::session::log(&format!("{op}: {} changed", changed.join(", ")));
        }
        Ok(out)
    }

    fn run_input(&mut self, op: &str, app: &ResolvedApp, req: &Req, win: &Win, size: Option<(f64, f64)>) -> input::Reply {
        let mods = mods_of(req);
        match op {
            "click" => {
                let button = str_of(req, "button").unwrap_or("left").to_string();
                let count = int_of(req, "count").unwrap_or(1).clamp(1, 3) as u32;
                let hold = int_of(req, "hold_ms").unwrap_or(22).clamp(0, 5000) as u32;
                if let Some(i) = int_of(req, "target").filter(|_| req.get("target").is_some_and(Value::is_number)) {
                    let el = self.uia().and_then(|u| u.element(app.pid, i)).map_err(|e| e.to_string())?;
                    return input::click_element(&el, win, &button, count);
                }
                let pt = point(req.get("target")).ok_or("invalid-args: click target must be an element index or [x, y]")?;
                input::click_point(win, size, pt, &button, count, hold, &mods)
            }
            "drag" => {
                let from = point_of(req, "from").map_err(|e| e.to_string())?;
                let to = point_of(req, "to").map_err(|e| e.to_string())?;
                input::drag(win, size, from, to, &mods)
            }
            "scroll" => {
                let dir = str_of(req, "direction").unwrap_or("down").to_string();
                let pages = num_of(req, "pages").unwrap_or(1.0);
                if let Some(i) = int_of(req, "target").filter(|_| req.get("target").is_some_and(Value::is_number)) {
                    let el = self.uia().and_then(|u| u.element(app.pid, i)).map_err(|e| e.to_string())?;
                    return input::scroll_element(&el, win, &dir, pages);
                }
                let pt = point(req.get("target")).ok_or("invalid-args: scroll target must be an element index or [x, y]")?;
                input::scroll_point(win, size, pt, &dir, pages)
            }
            "type" => input::type_text(win, &text_of(req, "text").map_err(|e| e.to_string())?),
            "key" => input::key(win, &text_of(req, "key").map_err(|e| e.to_string())?),
            _ => Err(format!("invalid-args: unknown op: {op}")),
        }
    }
}
