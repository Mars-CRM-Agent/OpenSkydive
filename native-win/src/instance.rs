//! Single-instance key: one helper per pipe, so a helper on a test or side pipe
//! (OPENSKYDIVE_NATIVE_SOCK) never blocks the default one, nor the reverse.

/// `Local\` mutex name for a pipe path such as `\\.\pipe\openskydive-native-admin`. The pipe's own
/// name already carries the user for the default pipe; any character a kernel object name cannot
/// hold (a backslash) becomes `-`, and the name is cut to stay well under MAX_PATH.
pub fn mutex_name(pipe: &str) -> String {
    let lower = pipe.to_lowercase();
    let name = lower.strip_prefix("\\\\.\\pipe\\").unwrap_or(&lower);
    let safe: String = name.chars().map(|c| if c.is_alphanumeric() || "-_.".contains(c) { c } else { '-' }).take(200).collect();
    format!("Local\\openskydive-native-pipe-{safe}")
}

/// Parses comma-separated owner process IDs from `OPENSKYDIVE_OWNER_PID` / `OPENSKYDIVE_APP_PID`.
/// Duplicates and non-positive or malformed entries are ignored.
pub fn owner_pids(raw: Option<&str>) -> Vec<u32> {
    let mut out = Vec::new();
    let Some(s) = raw else { return out };
    for part in s.split(',') {
        if let Ok(pid) = part.trim().parse::<u32>() {
            if pid > 0 && !out.contains(&pid) {
                out.push(pid);
            }
        }
    }
    out
}

/// Win32 error classification for `OpenProcess(PROCESS_SYNCHRONIZE, false, pid)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenOwnerError {
    /// `ERROR_INVALID_PARAMETER` (87): the PID does not exist.
    Gone,
    /// `ERROR_ACCESS_DENIED` (5): the process still exists, but its token cannot be opened.
    AccessDenied,
    /// Any other Win32 error; keep the helper running rather than exiting on an unknown error.
    Other(u32),
}

pub fn classify_open_process_error(win32_err: u32) -> OpenOwnerError {
    match win32_err {
        87 => OpenOwnerError::Gone,
        5 => OpenOwnerError::AccessDenied,
        code => OpenOwnerError::Other(code),
    }
}

#[cfg(test)]
mod tests {
    use super::{classify_open_process_error, mutex_name, owner_pids, OpenOwnerError};

    #[test]
    fn one_mutex_per_pipe() {
        let default = mutex_name("\\\\.\\pipe\\openskydive-native-admin");
        assert_eq!(default, "Local\\openskydive-native-pipe-openskydive-native-admin");
        assert_ne!(default, mutex_name("\\\\.\\pipe\\openskydive-native-e2e-42"));
        // Pipe names are case-insensitive, so are the instances.
        assert_eq!(default, mutex_name("\\\\.\\PIPE\\OpenSkydive-Native-Admin"));
    }

    #[test]
    fn no_backslash_after_the_namespace() {
        let n = mutex_name("\\\\.\\pipe\\a\\b c");
        assert_eq!(n.matches('\\').count(), 1);
        assert!(n.ends_with("a-b-c"));
    }

    #[test]
    fn parses_unique_positive_owner_pids() {
        assert_eq!(owner_pids(None), Vec::<u32>::new());
        assert_eq!(owner_pids(Some("")), Vec::<u32>::new());
        assert_eq!(owner_pids(Some("42")), vec![42]);
        assert_eq!(owner_pids(Some("100, 200, 100, 0, bad, -5")), vec![100, 200]);
    }

    #[test]
    fn open_process_error_only_treats_invalid_parameter_as_gone() {
        assert_eq!(classify_open_process_error(87), OpenOwnerError::Gone);
        assert_eq!(classify_open_process_error(5), OpenOwnerError::AccessDenied);
        assert_eq!(classify_open_process_error(6), OpenOwnerError::Other(6));
    }
}
