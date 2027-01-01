//! Brief-focus input on Windows for non-high-risk Electron and Chromium apps, and XAML clicks MSAA cannot do
//! (docs/windows-executor.md, docs/windows-input-spike.md).
//! Mirrors the macOS ElectronFocus exception: briefly focus the target window, send real input,
//! restore cursor and previous foreground/focus, and reply `focusTaken: true`, `focusMs`, and
//! `focusRestored` (`false` when the previous foreground is elevated and cannot be given back
//! from medium integrity). High-risk apps (terminals, password managers, consent and remote UI)
//! are always refused. Browsers are not high-risk (issue #65): the service enforces each browser's
//! switch (src/executor/browsers.js) before a request reaches the helper.

use super::keyname::{Mod, Spec};
use super::{send, surface, Reply, Win};
use crate::win::focus;
use serde_json::{Map, Value};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, IsIconic, SetCursorPos,
    SetForegroundWindow, ShowWindow, SW_RESTORE,
};

/// High-risk Windows apps that must never be driven (Internet Explorer, terminals, password managers,
/// consent/logon UI, remote desktop). Mirrors `HIGH_RISK` in `src/executor/approvals.js`.
const HIGH_RISK: &[&str] = &[
    "iexplore.exe",
    "1password.exe", "bitwarden.exe", "keepass.exe", "keepassxc.exe", "dashlane.exe",
    "icloudpasswords.exe", "stpass.exe", "kpm.exe", "buttercup.exe", "padloc.exe", "pwsafe.exe", "passbolt.exe",
    "cmd.exe", "powershell.exe", "pwsh.exe", "windowsterminal.exe", "wt.exe", "conhost.exe",
    "openconsole.exe", "mintty.exe", "wsl.exe", "bash.exe", "termius.exe",
    "consent.exe", "logonui.exe", "credentialuibroker.exe", "lockapp.exe",
    "mstsc.exe", "msrdc.exe", "anydesk.exe", "teamviewer.exe",
];

pub fn is_high_risk(image: &str) -> bool {
    let lower = image.trim().to_ascii_lowercase();
    let name = lower.rsplit(['\\', '/']).next().unwrap_or(&lower);
    HIGH_RISK.contains(&name)
}

fn mouse_down() -> bool {
    [VK_LBUTTON, VK_MBUTTON, VK_RBUTTON].iter().any(|vk| unsafe { GetAsyncKeyState(vk.0 as i32) < 0 })
}

fn same_point((x, y): (i32, i32), (a, b): (i32, i32)) -> bool {
    // Absolute SendInput coordinates round to the nearest screen pixel.
    x.abs_diff(a) <= 1 && y.abs_diff(b) <= 1
}

fn focus_window(target: HWND, previous: isize) -> bool {
    unsafe {
        if crate::cancel::check().is_err() { return false; }
        if IsIconic(target).as_bool() {
            let _ = ShowWindow(target, SW_RESTORE);
        }
        let me = GetCurrentThreadId();
        for attempt in 0..4 {
            if GetForegroundWindow() == target {
                return true;
            }
            if GetForegroundWindow().0 as isize != previous || mouse_down() { return false; }
            let cur_tid = GetWindowThreadProcessId(GetForegroundWindow(), None);
            let tgt_tid = GetWindowThreadProcessId(target, None);
            let a1 = cur_tid != 0 && cur_tid != me && AttachThreadInput(me, cur_tid, true).as_bool();
            let a2 = tgt_tid != 0 && tgt_tid != me && tgt_tid != cur_tid && AttachThreadInput(me, tgt_tid, true).as_bool();
            if attempt > 0 {
                // Zero-distance mouse move satisfies Windows foreground lock without pressing Alt.
                send::zero_move();
            }
            let _ = SetForegroundWindow(target);
            let _ = BringWindowToTop(target);
            if a2 {
                let _ = AttachThreadInput(me, tgt_tid, false);
            }
            if a1 {
                let _ = AttachThreadInput(me, cur_tid, false);
            }
            if GetForegroundWindow() == target {
                return true;
            }
            if crate::cancel::wait(30).is_err() { return false; }
        }
        GetForegroundWindow() == target
    }
}

fn run_brief<F: FnOnce() -> Result<(), String>>(win: &Win, destination: Option<(i32, i32)>, f: F) -> Reply {
    if is_high_risk(&win.image) {
        return Err(format!("needs-focus: {} is high risk (terminal or password manager); refusing to drive it", win.image));
    }
    // Real input in the foreground: no other request's input or focus check may run meanwhile.
    // The caller holds the gate shared (router_input.rs); this takes it alone, then shares again.
    let _alone = crate::win::shared::GATE.exclusive();
    crate::cancel::check()?;
    let top = surface::hwnd(win.hwnd);
    let before = focus::snapshot();
    let already_front = before.foreground == win.hwnd;
    let t0 = Instant::now();

    // No input hooks: sample again just before activation and dispatch. In particular
    // do not steal a drag or type into a window selected during Chromium activation.
    if mouse_down() { return Err("needs-focus: mouse button held by the user".into()); }
    if destination.is_some() || !already_front {
        crate::cancel::wait(32)?;
        let now = focus::snapshot();
        if now.foreground != before.foreground || now.cursor != before.cursor || mouse_down() {
            return Err("needs-focus: user moved the pointer or switched windows".into());
        }
    }
    if !already_front {
        if !focus_window(top, before.foreground) {
            focus::restore_from(&before, win.hwnd);
            return Err("needs-focus: could not briefly focus the window".into());
        }
        // Let Chromium's renderer process register window activation before input lands.
        let _ = crate::cancel::wait(60);
    }

    let ready = focus::snapshot();
    let mut sent = false;
    let op_res = crate::cancel::check().and_then(|_| {
        if ready.foreground != win.hwnd || ready.cursor != before.cursor || mouse_down() {
            return Err("needs-focus: foreground or cursor changed before input".into());
        }
        sent = true;
        f()
    });
    if sent { let _ = crate::cancel::wait(50); }

    // Keyboard input never owns the pointer. Never warp it back over a user's move.
    let after = focus::snapshot();
    if sent && destination.is_some_and(|p| same_point(after.cursor, p)) && !mouse_down()
        && (focus::same_owner(after.foreground, win.hwnd) || after.foreground == before.foreground) {
        let _ = unsafe { SetCursorPos(before.cursor.0, before.cursor.1) };
    }
    if !already_front && focus::same_owner(after.foreground, win.hwnd) {
        focus::restore_from(&before, win.hwnd);
        sleep(Duration::from_millis(20));
    }
    let restored = focus::snapshot().foreground == before.foreground;

    let ms = t0.elapsed().as_millis() as u64;
    op_res?;

    let mut out = Map::new();
    out.insert("via".into(), Value::String("brief-focus".into()));
    out.insert("focusTaken".into(), Value::Bool(true));
    out.insert("focusMs".into(), Value::Number(ms.into()));
    out.insert("focusRestored".into(), Value::Bool(restored));
    if !restored {
        out.insert("note".into(), Value::String("foreground changed, closed or could not be restored".into()));
    }
    Ok(out)
}

pub fn click(win: &Win, (x, y): (i32, i32), button: &str, count: u32, hold_ms: u32, mods: &[Mod]) -> Reply {
    run_brief(win, Some((x, y)), || send::click(x, y, button, count, hold_ms, mods))
}

pub fn drag(win: &Win, from: (i32, i32), to: (i32, i32), mods: &[Mod]) -> Reply {
    run_brief(win, Some(to), || send::drag(from, to, mods))
}

pub fn scroll(win: &Win, (x, y): (i32, i32), direction: &str, notches: u32) -> Reply {
    run_brief(win, Some((x, y)), || send::scroll(x, y, direction, notches))
}

pub fn type_text(win: &Win, text: &str) -> Reply {
    run_brief(win, None, || send::text(text))
}

pub fn key(win: &Win, spec: &Spec) -> Reply {
    run_brief(win, None, || send::key(spec))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_our_destination_may_move_back() {
        assert!(same_point((-200, 10), (-201, 11)));
        assert!(!same_point((15, 44), (13, 44)));
        assert!(!same_point((0, 0), (0, 2)));
    }

    #[test]
    fn high_risk_blocks_terminals_and_password_managers_not_browsers() {
        for blocked in ["iexplore.exe", "windowsterminal.exe", "termius.exe", "1password.exe", "keepassxc.exe", "iCloudPasswords.exe", "stpass.exe", "kpm.exe", "pwsafe.exe"] {
            assert!(is_high_risk(blocked), "{blocked} must be blocked");
        }
        for allowed in ["code.exe", "cursor.exe", "comfyui.exe", "obsidian.exe", "notion.exe", "iCloudHome.exe", "iCloudDrive.exe", "chrome.exe", "MSEdge.exe", "C:\\Program Files\\Brave\\brave.exe"] {
            assert!(!is_high_risk(allowed), "{allowed} should be allowed");
        }
    }
}
