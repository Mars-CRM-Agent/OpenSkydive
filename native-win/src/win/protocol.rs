//! The app a URI opens (#195: `ms-settings:display` opens Settings, whose process is
//! SystemSettings.exe, not `ms-settings:display.exe`): the packaged app whose AppUserModelID the
//! shell gives for the protocol (ASSOCSTR_APPID, measured on Windows 11 for ms-settings and
//! ms-photos). A desktop handler (https opens MSEdgeHTM, a ProgID) names no app here.

use windows::core::{HSTRING, PCWSTR, PWSTR};
use windows::Win32::UI::Shell::{AssocQueryStringW, ASSOCF_IS_PROTOCOL, ASSOCSTR_APPID};

/// The AppUserModelID of the packaged app `scheme:` links open, if Windows knows one.
pub fn handler_aumid(scheme: &str) -> Option<String> {
    let s = HSTRING::from(scheme);
    let mut buf = vec![0u16; 1024];
    let mut n = buf.len() as u32;
    let hr = unsafe { AssocQueryStringW(ASSOCF_IS_PROTOCOL, ASSOCSTR_APPID, PCWSTR(s.as_ptr()), PCWSTR::null(), Some(PWSTR(buf.as_mut_ptr())), &mut n) };
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..len])).filter(|a| hr.is_ok() && a.contains('!'))
}

