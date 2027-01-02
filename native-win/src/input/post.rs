//! Posted window messages: the background input path for classic Win32 and DirectUI windows,
//! and for text (WM_CHAR) into XAML. Nothing here moves the cursor or the foreground.

use super::coords::pack;
use super::hold::{post, posted, taken, with_mods};
use super::keyname::{Key, Mod, Spec};
use super::surface::{self, client};
use std::thread::sleep;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, VkKeyScanW, MAPVK_VK_TO_VSC};
use windows::Win32::UI::WindowsAndMessaging::*;

const ES_PASSWORD: u32 = 0x0020;
const EM_GETSEL: u32 = 0x00B0;

const MK_LBUTTON: usize = 0x01;
const MK_RBUTTON: usize = 0x02;
const MK_SHIFT: usize = 0x04;
const MK_CONTROL: usize = 0x08;
const MK_MBUTTON: usize = 0x10;

fn mk_mods(mods: &[Mod]) -> usize {
    mods.iter().map(|m| match m { Mod::Ctrl => MK_CONTROL, Mod::Shift => MK_SHIFT, _ => 0 }).sum()
}

pub fn click(h: HWND, x: i32, y: i32, button: &str, count: u32, hold_ms: u32, mods: &[Mod]) -> Result<(), String> {
    let (down, up, dbl, mk) = match button {
        "left" => (WM_LBUTTONDOWN, WM_LBUTTONUP, WM_LBUTTONDBLCLK, MK_LBUTTON),
        "right" => (WM_RBUTTONDOWN, WM_RBUTTONUP, WM_RBUTTONDBLCLK, MK_RBUTTON),
        "middle" => (WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MBUTTONDBLCLK, MK_MBUTTON),
        b => return Err(format!("invalid-args: unknown button: {b}")),
    };
    let (cx, cy) = client(h, x, y);
    let l = pack(cx, cy);
    let m = mk_mods(mods);
    crate::cancel::check()?;
    with_mods(h, mods, || {
        post(h, WM_MOUSEMOVE, m, l)?;
        crate::cancel::clicks(count, hold_ms, |i, pressed| {
            if !pressed { return post(h, up, m, l); }
            post(h, if i == 1 { dbl } else { down }, mk | m, l)
        })
    })
}

pub fn drag(h: HWND, from: (i32, i32), to: (i32, i32), mods: &[Mod]) -> Result<(), String> {
    let (fx, fy) = client(h, from.0, from.1);
    let (tx, ty) = client(h, to.0, to.1);
    let m = mk_mods(mods);
    with_mods(h, mods, || {
        post(h, WM_MOUSEMOVE, m, pack(fx, fy))?;
        post(h, WM_LBUTTONDOWN, MK_LBUTTON | m, pack(fx, fy))?;
        for s in 1..=12 {
            sleep(Duration::from_millis(12));
            post(h, WM_MOUSEMOVE, MK_LBUTTON | m, pack(fx + (tx - fx) * s / 12, fy + (ty - fy) * s / 12))?;
        }
        post(h, WM_LBUTTONUP, m, pack(tx, ty))
    })
}

/// Wheel messages carry screen coordinates. One message per notch.
pub fn wheel(h: HWND, x: i32, y: i32, direction: &str, notches: u32) -> Result<(), String> {
    let (msg, sign) = match direction {
        "down" => (WM_MOUSEWHEEL, -1),
        "up" => (WM_MOUSEWHEEL, 1),
        "right" => (WM_MOUSEHWHEEL, 1),
        "left" => (WM_MOUSEHWHEEL, -1),
        d => return Err(format!("invalid-args: unknown direction: {d}")),
    };
    let delta = (sign * WHEEL_DELTA as i32) as i16 as u16 as usize;
    for _ in 0..notches.max(1) {
        post(h, msg, delta << 16, pack(x, y))?;
        sleep(Duration::from_millis(8));
    }
    Ok(())
}

fn is_readable_edit(h: HWND) -> bool {
    let cls = surface::class(h);
    if !(cls.eq_ignore_ascii_case("Edit") || cls.starts_with("RichEdit")) {
        return false;
    }
    let style = unsafe { GetWindowLongW(h, GWL_STYLE) } as u32;
    (style & ES_PASSWORD) == 0
}

fn read_edit_text(h: HWND) -> Option<String> {
    let mut len = 0usize;
    if unsafe { SendMessageTimeoutW(h, WM_GETTEXTLENGTH, WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, 1000, Some(&mut len)) }.0 == 0 {
        return None;
    }
    let mut buf = vec![0u16; len + 2];
    let mut copied = 0usize;
    if unsafe {
        SendMessageTimeoutW(h, WM_GETTEXT, WPARAM(len + 1), LPARAM(buf.as_mut_ptr() as isize), SMTO_ABORTIFHUNG, 1000, Some(&mut copied))
    }.0 == 0 {
        return None;
    }
    Some(String::from_utf16_lossy(&buf[..copied.min(buf.len())]))
}

fn selection_len(h: HWND) -> usize {
    let (mut start, mut end) = (0u32, 0u32);
    let mut r = 0usize;
    let ok = unsafe {
        SendMessageTimeoutW(
            h, EM_GETSEL,
            WPARAM(&mut start as *mut u32 as usize),
            LPARAM(&mut end as *mut u32 as isize),
            SMTO_ABORTIFHUNG, 500, Some(&mut r),
        )
    }.0 != 0;
    if ok && end >= start { (end - start) as usize } else { 0 }
}

fn normalize_newlines(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n")
}

fn post_char(h: HWND, c: char) -> Result<(), String> {
    match c {
        '\n' => keyed(h, 0x0D),
        '\r' => Ok(()),
        '\t' => keyed(h, 0x09),
        c => {
            let mut b = [0u16; 2];
            for u in c.encode_utf16(&mut b) {
                post(h, WM_CHAR, *u as usize, 1)?;
            }
            Ok(())
        }
    }
}

/// Text as WM_CHAR, one per UTF-16 unit (surrogate pairs in order), `\n` and `\t` as keys, each
/// with the text around it in order (settle). For standard Edit and RichEdit controls, probes with
/// the first character so a freshly started editor does not drop the leading characters, then reads
/// the control back to verify that every character landed.
pub fn text(h: HWND, s: &str) -> Result<(), String> {
    if s.is_empty() {
        return Ok(());
    }
    let before = if is_readable_edit(h) { read_edit_text(h).map(|t| normalize_newlines(&t)) } else { None };
    if let Some(before_text) = before {
        let want = normalize_newlines(s);
        let sel_len = selection_len(h);
        let mut chars = want.chars();
        if let Some(first) = chars.next() {
            if sel_len == 0 {
                let deadline = Instant::now() + Duration::from_secs(2);
                let mut accepted = false;
                while Instant::now() < deadline {
                    let b0 = posted();
                    post_char(h, first)?;
                    taken(h, posted().wrapping_sub(b0), Duration::from_secs(2));
                    let changed = |t: Option<String>| t.is_some_and(|v| normalize_newlines(&v) != before_text);
                    if changed(read_edit_text(h)) {
                        accepted = true;
                        break;
                    }
                    sleep(Duration::from_millis(40));
                    if changed(read_edit_text(h)) {
                        accepted = true;
                        break;
                    }
                    sleep(Duration::from_millis(80));
                }
                if !accepted {
                    return Err(format!(
                        "incomplete: target edit control did not accept the first of {} characters ({})",
                        want.chars().count(), surface::class(h)
                    ));
                }
            } else {
                post_char(h, first)?;
            }
            let (mut n, before_rest) = (0usize, posted());
            for c in chars {
                post_char(h, c)?;
                n += 1;
                if n % 64 == 0 {
                    sleep(Duration::from_millis(4));
                }
            }
            taken(h, posted().wrapping_sub(before_rest), Duration::from_secs(5));
            let expected_min = before_text.chars().count().saturating_sub(sel_len) + want.chars().count();
            let check = || {
                let got = read_edit_text(h).map(|t| normalize_newlines(&t));
                let ok = got.as_deref().is_some_and(|a| a.contains(&want) && a.chars().count() >= expected_min);
                (ok, got)
            };
            let (mut ok, mut got) = check();
            if !ok {
                sleep(Duration::from_millis(120));
                (ok, got) = check();
            }
            if !ok {
                let base = before_text.chars().count().saturating_sub(sel_len);
                let added = got.as_deref().map_or(0, |a| a.chars().count().saturating_sub(base));
                return Err(format!(
                    "incomplete: typed {} of {} characters into {}",
                    added, want.chars().count(), surface::class(h)
                ));
            }
        }
        return Ok(());
    }
    let (mut n, before_posted) = (0, posted());
    for c in s.chars() {
        post_char(h, c)?;
        n += 1;
        if n % 64 == 0 {
            sleep(Duration::from_millis(4));
        }
    }
    taken(h, posted().wrapping_sub(before_posted), Duration::from_secs(5));
    Ok(())
}

/// Return or Tab inside posted text. The target's message loop turns the posted key-down into its
/// character (TranslateMessage posts WM_CHAR) at the end of its queue, behind any text posted after
/// the key, and editors such as Word break the line on that character: "\n橙子" typed into Word came
/// out as "橙子" with the break after it (Windows test machine, 2026-12-29). So the key goes out once the text
/// before it has been taken, and the text after it once the key has.
fn keyed(h: HWND, vk: u16) -> Result<(), String> {
    settle(h);
    key(h, &Spec { mods: vec![], key: Key::Vk(vk, false) })?;
    settle(h);
    Ok(())
}

/// Waits up to a second for the target's thread to take what was posted to it; the pause covers a loop
/// that only peeks between messages.
fn settle(h: HWND) {
    taken(h, 0, Duration::from_secs(1));
    sleep(Duration::from_millis(30));
}

fn key_lparam(vk: u16, ext: bool, up: bool, alt: bool) -> isize {
    let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as isize;
    let mut l = 1 | (scan << 16) | if ext { 1 << 24 } else { 0 } | if alt { 1 << 29 } else { 0 };
    if up {
        l |= (1 << 30) | (1 << 31);
    }
    l
}

/// The virtual key and extra Shift a character needs on the current keyboard layout.
pub fn char_key(c: char) -> Option<(u16, bool)> {
    let mut b = [0u16; 2];
    if c.encode_utf16(&mut b).len() != 1 {
        return None;
    }
    let r = unsafe { VkKeyScanW(b[0]) };
    if r == -1 {
        return None;
    }
    Some(((r & 0xFF) as u16, r & 0x100 != 0))
}

pub fn key(h: HWND, spec: &Spec) -> Result<(), String> {
    let mut mods = spec.mods.clone();
    let (vk, ext) = match spec.key {
        Key::Vk(v, e) => (v, e),
        Key::Char(c) if mods.is_empty() => return post(h, WM_CHAR, c as usize, 1),
        Key::Char(c) => {
            let (v, shift) = char_key(c).ok_or_else(|| format!("invalid-args: no key types {c:?} on this keyboard layout"))?;
            if shift && !mods.contains(&Mod::Shift) {
                mods.push(Mod::Shift);
            }
            (v, false)
        }
    };
    let alt = mods.contains(&Mod::Alt) && !mods.contains(&Mod::Ctrl);
    let (kd, ku) = if alt { (WM_SYSKEYDOWN, WM_SYSKEYUP) } else { (WM_KEYDOWN, WM_KEYUP) };
    with_mods(h, &mods, || {
        for m in &mods {
            post(h, kd, m.vk() as usize, key_lparam(m.vk(), false, false, alt))?;
        }
        post(h, kd, vk as usize, key_lparam(vk, ext, false, alt))?;
        post(h, ku, vk as usize, key_lparam(vk, ext, true, alt))?;
        for m in mods.iter().rev() {
            post(h, ku, m.vk() as usize, key_lparam(m.vk(), false, true, alt))?;
        }
        Ok(())
    })
}
