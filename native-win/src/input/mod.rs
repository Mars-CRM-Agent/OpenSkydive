//! Background input: click, drag, scroll, type, key (docs/windows-executor.md, "Operations").
//! The method order per surface comes from the input spike (docs/windows-input-spike.md):
//! posted messages for classic Win32 and DirectUI windows, MSAA for XAML clicks, WM_CHAR for
//! text. Never SendInput, SetCursorPos, SetForegroundWindow, UIA SetFocus or UIA pattern calls
//! (the latter bring the target to the front); what cannot be done in the background answers
//! `needs-focus: <why>`.

mod brief_focus;
mod coords;
mod cover;
mod hold;
mod keyname;
mod msaa;
mod post;
mod send;
mod surface;

pub use brief_focus::is_high_risk;
use keyname::{Key, Mod};
use serde_json::{Map, Value};
use surface::{child_at, focus_of, hwnd, kind, Kind};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Accessibility::{IUIAutomationElement, UIA_TogglePatternId};

/// The target window: HWND, owner pid and its DWM extended frame bounds (x, y, w, h) in
/// physical pixels, the same rect `window` reports and frames cover.
pub struct Win {
    pub hwnd: isize,
    pub pid: u32,
    pub rect: (i32, i32, i32, i32),
    pub image: String,
}

pub type Reply = Result<Map<String, Value>, String>;

fn done(via: &str, note: String) -> Reply {
    let mut m = Map::new();
    m.insert("via".into(), Value::String(via.into()));
    if !note.is_empty() {
        m.insert("note".into(), Value::String(note));
    }
    Ok(m)
}

/// Adds what covered the point to a successful reply (input/cover.rs).
fn noted(r: Reply, covered: Option<String>) -> Reply {
    let mut m = r?;
    if let Some(c) = covered {
        m.insert("covered".into(), Value::String(c));
    }
    Ok(m)
}

/// What covers the point, for every surface but XAML, whose MSAA actions do not go through the mouse.
fn cover_of(win: &Win, k: Kind, (x, y): (i32, i32)) -> Result<Option<String>, String> {
    if k == Kind::Xaml {
        Ok(None)
    } else {
        cover::check(win, x, y)
    }
}

fn mods_of(names: &[String]) -> Result<Vec<Mod>, String> {
    names.iter().map(|n| keyname::modifier(n).ok_or_else(|| format!("invalid-args: unknown modifier: {n}"))).collect()
}

fn element_centre(el: &IUIAutomationElement) -> Result<(i32, i32), String> {
    let r = unsafe { el.CurrentBoundingRectangle() }.map_err(|e| format!("not-found: element is gone ({e})"))?;
    if r.right <= r.left || r.bottom <= r.top {
        return Err("not-found: element has no area on screen".into());
    }
    Ok(((r.left + r.right) / 2, (r.top + r.bottom) / 2))
}

pub fn click_element(el: &IUIAutomationElement, win: &Win, button: &str, count: u32) -> Reply {
    let p = element_centre(el)?;
    // XAML toggle switches answer the MSAA press and stay as they were (Settings), so click them
    // for real. Asking for the pattern is a read and takes no focus.
    let toggles = unsafe { el.GetCurrentPattern(UIA_TogglePatternId) }.is_ok();
    if toggles && kind(child_at(hwnd(win.hwnd), p.0, p.1)) == Kind::Xaml {
        cover::check(win, p.0, p.1)?;
        return brief_focus::click(win, p, button, count, 22, &[]);
    }
    click_screen(win, p, button, count, 22, &[])
}

pub fn click_point(
    win: &Win, size: Option<(f64, f64)>, pt: (f64, f64), button: &str, count: u32, hold_ms: u32, mods: &[String],
) -> Reply {
    let p = coords::to_screen(win.rect, size, pt)?;
    click_screen(win, p, button, count, hold_ms, &mods_of(mods)?)
}

fn click_screen(win: &Win, (x, y): (i32, i32), button: &str, count: u32, hold: u32, mods: &[Mod]) -> Reply {
    let top = hwnd(win.hwnd);
    let target = child_at(top, x, y);
    let covered = cover_of(win, kind(target), (x, y))?;
    noted(click_at(win, target, (x, y), button, count, hold, mods), covered)
}

fn click_at(win: &Win, target: HWND, (x, y): (i32, i32), button: &str, count: u32, hold: u32, mods: &[Mod]) -> Reply {
    let top = hwnd(win.hwnd);
    match kind(target) {
        Kind::Message => {
            post::click(target, x, y, button, count, hold, mods)?;
            done("message", surface::class(target))
        }
        Kind::Xaml => {
            if button == "left" && count == 1 && mods.is_empty() && hold <= 1000 {
                let r = msaa::click(target, x, y).or_else(|e| {
                    if target != top && !e.ends_with(msaa::DISABLED) { msaa::click(top, x, y) } else { Err(e) }
                });
                match r {
                    Ok(what) => return done("msaa", what),
                    // a real click on a disabled control does nothing and would pass for done
                    Err(e) if e.ends_with(msaa::DISABLED) => return Err(e),
                    Err(_) => {}
                }
            }
            // No background route (WinUI 3 toolbars, combo boxes, right and double clicks): a real
            // click with the window briefly in front, as for Chromium. Our own windows must be clear.
            cover::check(win, x, y)?;
            brief_focus::click(win, (x, y), button, count, hold, mods)
        }
        Kind::Chromium => brief_focus::click(win, (x, y), button, count, hold, mods),
    }
}

pub fn drag(win: &Win, size: Option<(f64, f64)>, from: (f64, f64), to: (f64, f64), mods: &[String]) -> Reply {
    let a = coords::to_screen(win.rect, size, from)?;
    let b = coords::to_screen(win.rect, size, to)?;
    let target = child_at(hwnd(win.hwnd), a.0, a.1);
    let covered = cover_of(win, kind(target), a)?;
    let r = match kind(target) {
        Kind::Message => post::drag(target, a, b, &mods_of(mods)?).and_then(|_| done("message", surface::class(target))),
        Kind::Xaml => Err("needs-focus: XAML windows ignore background drags".into()),
        Kind::Chromium => brief_focus::drag(win, a, b, &mods_of(mods)?),
    };
    noted(r, covered)
}

pub fn scroll_element(el: &IUIAutomationElement, win: &Win, direction: &str, pages: f64) -> Reply {
    let p = element_centre(el)?;
    scroll_screen(win, p, direction, pages)
}

pub fn scroll_point(win: &Win, size: Option<(f64, f64)>, pt: (f64, f64), direction: &str, pages: f64) -> Reply {
    let p = coords::to_screen(win.rect, size, pt)?;
    scroll_screen(win, p, direction, pages)
}

fn scroll_screen(win: &Win, (x, y): (i32, i32), direction: &str, pages: f64) -> Reply {
    let target = child_at(hwnd(win.hwnd), x, y);
    let notches = (pages.abs() * 5.0).round().clamp(1.0, 100.0) as u32;
    let covered = cover_of(win, kind(target), (x, y))?;
    let r = match kind(target) {
        Kind::Message => post::wheel(target, x, y, direction, notches)
            .and_then(|_| done("message", format!("{notches} wheel notches to {}", surface::class(target)))),
        Kind::Xaml => Err("needs-focus: XAML windows ignore background wheel messages".into()),
        Kind::Chromium => brief_focus::scroll(win, (x, y), direction, notches),
    };
    noted(r, covered)
}

pub fn type_text(win: &Win, text: &str) -> Reply {
    let top = hwnd(win.hwnd);
    let mut f = focus_of(top);
    // A freshly started editor (e.g. Windows 11 Notepad) can expose its top-level frame briefly
    // before its edit child receives focus; wait up to 500 ms for a child control to settle.
    if f == top {
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(500);
        while f == top && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(40));
            f = focus_of(top);
        }
    }
    match kind(f) {
        Kind::Chromium => brief_focus::type_text(win, text),
        k => {
            if k == Kind::Xaml && text.contains(['\n', '\t']) {
                return Err("needs-focus: XAML windows ignore background Return and Tab keys".into());
            }
            post::text(f, text)?;
            done("message", surface::class(f))
        }
    }
}

pub fn key(win: &Win, spec: &str) -> Reply {
    let s = keyname::parse(spec)?;
    if s.mods.contains(&Mod::Win) || s.key == Key::Vk(0x5B, true) {
        return Err("needs-focus: the Windows key acts only through real input".into());
    }
    let f = focus_of(hwnd(win.hwnd));
    match kind(f) {
        Kind::Chromium => brief_focus::key(win, &s),
        Kind::Xaml => {
            // XAML reads characters from WM_CHAR but ignores posted key-down messages
            let c = match (s.mods.is_empty(), s.key) {
                (true, Key::Char(c)) => Some(c),
                (true, Key::Vk(v, false)) if (0x30..=0x39).contains(&v) || (0x41..=0x5A).contains(&v) => {
                    Some((v as u8 as char).to_ascii_lowercase())
                }
                _ => None,
            };
            let c = c.ok_or_else(|| format!("needs-focus: XAML windows ignore background key presses ({spec})"))?;
            post::text(f, &c.to_string())?;
            done("message", format!("WM_CHAR to {}", surface::class(f)))
        }
        Kind::Message => {
            post::key(f, &s)?;
            done("message", surface::class(f))
        }
    }
}

/// Every op releases what it pressed before it returns, so nothing is held here.
pub fn reset() {}
