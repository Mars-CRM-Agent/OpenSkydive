//! The DevTools port a running process was started with, read from its own command line. The service asks with every
//! `pid` op (src/executor/cdp.js): reading it here takes well under a millisecond, where a PowerShell query took 2 to 3 s
//! before the input it was for.

use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

#[link(name = "ntdll")]
unsafe extern "system" {
    fn NtQueryInformationProcess(process: HANDLE, class: i32, info: *mut core::ffi::c_void, len: u32, used: *mut u32) -> i32;
}

/// ProcessCommandLineInformation: a UNICODE_STRING followed by its text (Windows 8.1 and later).
const COMMAND_LINE: i32 = 60;
/// UNICODE_STRING on 64-bit Windows: two u16 lengths in bytes, padding, then the text pointer.
const HEADER: usize = 16;

pub fn command_line(pid: u32) -> Option<String> {
    let p = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut used = 0u32;
    // u64 elements keep the header aligned
    let mut buf = vec![0u64; 1024];
    let mut r = unsafe { NtQueryInformationProcess(p, COMMAND_LINE, buf.as_mut_ptr().cast(), (buf.len() * 8) as u32, &mut used) };
    if r < 0 && used as usize > buf.len() * 8 {
        buf = vec![0u64; used as usize / 8 + 1];
        r = unsafe { NtQueryInformationProcess(p, COMMAND_LINE, buf.as_mut_ptr().cast(), (buf.len() * 8) as u32, &mut used) };
    }
    let _ = unsafe { CloseHandle(p) };
    if r < 0 {
        return None;
    }
    let bytes: Vec<u8> = buf.iter().flat_map(|w| w.to_ne_bytes()).collect();
    text_of(&bytes)
}

fn text_of(bytes: &[u8]) -> Option<String> {
    let len = u16::from_ne_bytes([*bytes.first()?, *bytes.get(1)?]) as usize;
    let text = bytes.get(HEADER..HEADER + len)?;
    Some(String::from_utf16_lossy(&text.chunks_exact(2).map(|c| u16::from_ne_bytes([c[0], c[1]])).collect::<Vec<_>>()))
}

/// The port of `--remote-debugging-port=<n>`; 0 (none, or one the process picks itself) is no port.
pub fn debug_port(line: &str) -> u16 {
    const FLAG: &str = "--remote-debugging-port=";
    let Some(at) = line.find(FLAG) else { return 0 };
    let digits: String = line[at + FLAG.len()..].trim_start_matches('"').chars().take_while(char::is_ascii_digit).collect();
    digits.parse().unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn port_is_read_from_the_flag_only() {
        assert_eq!(debug_port(r#""C:\Apps\Code.exe" --remote-debugging-port=9222 --x"#), 9222);
        assert_eq!(debug_port("code.exe --remote-debugging-port=0"), 0);
        assert_eq!(debug_port("code.exe --remote-debugging-port=99999"), 0);
        assert_eq!(debug_port("code.exe --remote-debugging-pipe 9222"), 0);
    }

    #[test]
    fn own_command_line_is_readable() {
        let line = command_line(std::process::id()).expect("own command line");
        assert!(line.to_lowercase().contains("native"), "{line}");
    }
}
