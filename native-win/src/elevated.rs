//! What a picture of an elevated window may show. Windows keeps a medium-integrity helper from driving such a window
//! (`permission: elevated`), but its picture may be read: that window alone, never the screen around it. Password
//! managers are never pictured this way. Mirrors the names in `src/point/secret-windows.js`.

/// Names of password managers, without `.exe`; `*` stands for any ending.
const PASSWORDS: &[&str] = &[
    "1password*", "bitwarden", "dashlane", "keepass*", "keeweb", "lastpass", "enpass", "nordpass", "roboform", "strongbox",
    "proton pass", "protonpass", "keeper", "keeper desktop", "keeper password manager", "keeperpasswordmanager", "macpass",
    "buttercup", "secrets", "passwords", "icloudpasswords", "icloud passwords", "icloud 密码", "icloud 密碼", "stpass", "sticky password",
    "kpm", "kaspersky password manager", "zoho vault", "norton password manager", "pwsafe", "password safe", "padloc", "passbolt",
];

fn names_password_manager(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    let base = lower.rsplit(['\\', '/']).next().unwrap_or(&lower);
    let base = base.strip_suffix(".exe").unwrap_or(base);
    PASSWORDS.iter().any(|p| p.strip_suffix('*').map_or(base == *p, |start| base.starts_with(start)))
}

/// Why this window's picture is not given, or None when it may be taken. `size`: its frame bounds on the screen;
/// `displays`: how many displays those touch.
pub fn no_picture(image: &str, title: &str, minimized: bool, size: (i32, i32), displays: usize) -> Option<&'static str> {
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
    if size.0 <= 0 || size.1 <= 0 {
        return Some("its place could not be measured");
    }
    (displays != 1).then_some("it is not on one display")
}

/// The rect (left, top, right, bottom) without its outer 16 px, to ask which displays a window is on: a maximized window
/// may reach a few pixels past its display, and is still on that one.
pub fn inner(r: (i32, i32, i32, i32)) -> (i32, i32, i32, i32) {
    let (dx, dy) = (((r.2 - r.0 - 1) / 2).clamp(0, 16), ((r.3 - r.1 - 1) / 2).clamp(0, 16));
    (r.0 + dx, r.1 + dy, r.2 - dx, r.3 - dy)
}

/// Whether a capture has the size of the window it is meant to show: its frame bounds, or the window rect around them
/// (with the invisible resize border). Rounding may move an edge by a pixel or two.
pub fn is_its_size(picture: (i32, i32), frame: (i32, i32), window: (i32, i32)) -> bool {
    let near = |a: (i32, i32)| (picture.0 - a.0).abs() <= 2 && (picture.1 - a.1).abs() <= 2;
    picture.0 > 0 && picture.1 > 0 && (near(frame) || near(window))
}

#[cfg(test)]
mod tests {
    use super::*;
    const SIZE: (i32, i32) = (800, 600);

    #[test]
    fn an_ordinary_window_may_be_pictured() {
        for image in ["powershell.exe", "regedit.exe", "mmc.exe", "taskmgr.exe"] {
            assert_eq!(no_picture(image, "1Password - notes", false, SIZE, 1), None, "{image}");
        }
    }

    #[test]
    fn a_password_manager_never_is() {
        for image in ["KeePassXC.exe", "KeePass.exe", "1Password.exe", r"C:\Apps\Bitwarden.exe", "LastPass.exe", "Proton Pass.exe", "ProtonPass.exe", "iCloudPasswords.exe", "stpass.exe", "kpm.exe", "pwsafe.exe", "Padloc.exe", "passbolt.exe"] {
            assert_eq!(no_picture(image, "", false, SIZE, 1), Some("it is a password manager"), "{image}");
        }
        assert_eq!(no_picture("ApplicationFrameHost.exe", "Bitwarden", false, SIZE, 1), Some("it is a password manager"));
        for title in ["iCloud 密码", "iCloud Passwords", "Zoho Vault"] {
            assert_eq!(no_picture("ApplicationFrameHost.exe", title, false, SIZE, 1), Some("it is a password manager"), "{title}");
        }
        assert_eq!(no_picture("iCloudHome.exe", "iCloud", false, SIZE, 1), None);
        assert_eq!(no_picture("ApplicationFrameHost.exe", "Calculator", false, SIZE, 1), None);
    }

    #[test]
    fn a_window_that_cannot_be_told_or_measured_is_not() {
        assert!(no_picture("", "x", false, SIZE, 1).is_some());
        assert!(no_picture("regedit.exe", "", true, SIZE, 1).is_some());
        assert!(no_picture("regedit.exe", "", false, (0, 600), 1).is_some());
        assert!(no_picture("regedit.exe", "", false, (800, -1), 1).is_some());
    }

    #[test]
    fn a_window_across_two_displays_or_on_none_is_not() {
        assert_eq!(no_picture("regedit.exe", "", false, SIZE, 2), Some("it is not on one display"));
        assert_eq!(no_picture("regedit.exe", "", false, SIZE, 0), Some("it is not on one display"));
    }

    #[test]
    fn a_maximized_window_stays_on_its_own_display() {
        // Its resize border (8 px at 100 %, 12 px at 150 %) reaches past a 1920 x 1080 display; one half across does not.
        assert_eq!(inner((-8, -8, 1928, 1048)), (8, 8, 1912, 1032));
        assert_eq!(inner((-12, -12, 1932, 1052)), (4, 4, 1916, 1036));
        assert!(inner((960, 0, 2880, 1080)).2 > 1920);
        let tiny = inner((10, 10, 12, 11));
        assert!(tiny.2 > tiny.0 && tiny.3 > tiny.1, "{tiny:?}");
    }

    #[test]
    fn a_picture_of_another_size_is_not_this_window() {
        let (frame, window) = ((686, 473), (700, 480));
        for same in [frame, window, (687, 472)] {
            assert!(is_its_size(same, frame, window), "{same:?}");
        }
        // Scaled by 150 %, the whole display, one side only, nothing.
        for other in [(1029, 710), (457, 315), (1280, 720), (686, 720), (0, 0)] {
            assert!(!is_its_size(other, frame, window), "{other:?}");
        }
    }
}
