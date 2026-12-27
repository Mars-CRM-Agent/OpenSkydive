//! What a picture of an elevated window may show. Windows keeps a medium-integrity helper from driving such a window
//! (`permission: elevated`), but its picture may be read: that window alone, never the screen around it. Password
//! managers are never pictured this way. Mirrors the names in `src/point/secret-windows.js`.

/// Names of password managers, without `.exe`; `*` stands for any ending.
const PASSWORDS: &[&str] = &[
    "1password*", "bitwarden", "dashlane", "keepass*", "keeweb", "lastpass", "enpass", "nordpass", "roboform", "strongbox",
    "proton pass", "protonpass", "keeper", "keeper desktop", "keeper password manager", "keeperpasswordmanager", "macpass",
    "buttercup", "secrets", "passwords",
];

fn names_password_manager(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    let base = lower.rsplit(['\\', '/']).next().unwrap_or(&lower);
    let base = base.strip_suffix(".exe").unwrap_or(base);
    PASSWORDS.iter().any(|p| p.strip_suffix('*').map_or(base == *p, |start| base.starts_with(start)))
}

/// Why this window's picture is not given, or None when it may be taken. `size`: its frame bounds on the screen.
pub fn no_picture(image: &str, title: &str, minimized: bool, size: (i32, i32)) -> Option<&'static str> {
    if image.trim().is_empty() {
        return Some("its program is unknown");
    }
    // A Store app's window belongs to the shared frame host: its title names the app.
    if names_password_manager(image) || (image.eq_ignore_ascii_case("applicationframehost.exe") && names_password_manager(title)) {
        return Some("it is a password manager");
    }
    if minimized {
        return Some("it is minimized, and an elevated window cannot be restored");
    }
    (size.0 <= 0 || size.1 <= 0).then_some("its place could not be measured")
}

#[cfg(test)]
mod tests {
    use super::*;
    const SIZE: (i32, i32) = (800, 600);

    #[test]
    fn an_ordinary_window_may_be_pictured() {
        for image in ["powershell.exe", "regedit.exe", "mmc.exe", "taskmgr.exe"] {
            assert_eq!(no_picture(image, "1Password - notes", false, SIZE), None, "{image}");
        }
    }

    #[test]
    fn a_password_manager_never_is() {
        for image in ["KeePassXC.exe", "KeePass.exe", "1Password.exe", r"C:\Apps\Bitwarden.exe", "LastPass.exe", "Proton Pass.exe", "ProtonPass.exe"] {
            assert_eq!(no_picture(image, "", false, SIZE), Some("it is a password manager"), "{image}");
        }
        assert_eq!(no_picture("ApplicationFrameHost.exe", "Bitwarden", false, SIZE), Some("it is a password manager"));
        assert_eq!(no_picture("ApplicationFrameHost.exe", "Calculator", false, SIZE), None);
    }

    #[test]
    fn a_window_that_cannot_be_told_or_measured_is_not() {
        assert!(no_picture("", "x", false, SIZE).is_some());
        assert!(no_picture("regedit.exe", "", true, SIZE).is_some());
        assert!(no_picture("regedit.exe", "", false, (0, 600)).is_some());
        assert!(no_picture("regedit.exe", "", false, (800, -1)).is_some());
    }
}
