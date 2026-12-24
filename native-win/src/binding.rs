//! Window binding, the platform-neutral part (docs/windows-executor.md, "Window binding"). A run
//! works in one window of an app: the helper names the window a read used (`bound`) and later ops
//! carry it (`bind`), so another window of the same app (a second File Explorer folder window, in
//! its own explorer.exe process) never takes the run's keys and clicks.

use crate::appname::{self, AppQuery};

/// What is known about the process that owns a bound window.
pub struct Owner<'a> {
    /// Lower-case image name, `explorer.exe`.
    pub image: &'a str,
    pub path: Option<&'a str>,
    pub aumid: Option<&'a str>,
    pub title: &'a str,
    pub description: &'a str,
}

/// Whether a bound window still belongs to an app `q` names. A window handle can be reused by
/// another app after its window closed; such a window is not the bound one.
pub fn owned_by(q: &AppQuery, o: &Owner, handler: Option<&str>) -> bool {
    let norm = |p: &str| p.replace('/', "\\").to_lowercase();
    match q {
        AppQuery::ExePath(p) => o.path.is_some_and(|x| norm(x) == norm(p)),
        AppQuery::Aumid(a) => o.aumid.is_some_and(|x| x.eq_ignore_ascii_case(a)),
        AppQuery::Uri { .. } => matches!((o.aumid, handler), (Some(x), Some(h)) if x.eq_ignore_ascii_case(h)),
        AppQuery::Image { image, name } => {
            o.image == image || appname::text_matches(name, o.title) || appname::text_matches(name, o.description)
        }
    }
}

/// Candidate processes of one app, front first: by the z-order position of each one's frontmost
/// app window (`z`), the ones without a window after them; each group keeps its given order. With
/// folder windows in several explorer.exe processes, the process listed first used to win
/// whichever window the user or the run had in front.
pub fn front_first<T>(mut cands: Vec<(u32, T)>, z: impl Fn(u32) -> Option<usize>) -> Vec<(u32, T)> {
    cands.sort_by_key(|(pid, _)| z(*pid).unwrap_or(usize::MAX));
    cands
}

/// A window of the bound process other than the bound one, in front of it: shown instead when it is
/// of another kind (a copy or conflict dialog, File Explorer's OperationStatusWindow), never when it
/// is another window of the same kind (another folder window) or minimized.
pub fn shows_instead(bound_class: &str, front_class: &str, front_minimized: bool) -> bool {
    !front_minimized && bound_class != front_class
}

#[cfg(test)]
mod tests {
    use super::*;

    fn owner<'a>(image: &'a str, title: &'a str) -> Owner<'a> {
        Owner { image, path: Some("C:\\Windows\\explorer.exe"), aumid: None, title, description: "Windows Explorer" }
    }

    #[test]
    fn bound_window_must_still_be_the_apps() {
        let q = appname::parse("explorer.exe").unwrap();
        assert!(owned_by(&q, &owner("explorer.exe", "Sorted"), None));
        // The handle now belongs to another app's window.
        assert!(!owned_by(&q, &owner("notepad.exe", "Untitled - Notepad"), None));
        // An app named by its description or window title, as by_text finds it.
        assert!(owned_by(&appname::parse("Windows Explorer").unwrap(), &owner("explorer.exe", "x"), None));
        assert!(owned_by(&appname::parse("C:/Windows/EXPLORER.EXE").unwrap(), &owner("explorer.exe", "x"), None));
        assert!(!owned_by(&appname::parse("D:\\explorer.exe").unwrap(), &owner("explorer.exe", "x"), None));
        let settings = Owner { image: "systemsettings.exe", path: None, aumid: Some("windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel"), title: "Settings", description: "" };
        let uri = appname::parse("ms-settings:display").unwrap();
        assert!(owned_by(&uri, &settings, Some("windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel")));
        assert!(!owned_by(&uri, &settings, None));
    }

    #[test]
    fn processes_with_the_frontmost_window_come_first() {
        // Toolhelp lists the older Downloads process (pid 10) first; the run's window (pid 20) is in front.
        let z = |pid: u32| match pid { 10 => Some(7), 20 => Some(2), _ => None };
        let got: Vec<u32> = front_first(vec![(5, ()), (10, ()), (20, ()), (30, ())], z).into_iter().map(|c| c.0).collect();
        assert_eq!(got, vec![20, 10, 5, 30]);
    }

    #[test]
    fn another_folder_window_never_replaces_the_bound_one() {
        assert!(!shows_instead("CabinetWClass", "CabinetWClass", false));
        assert!(shows_instead("CabinetWClass", "OperationStatusWindow", false));
        assert!(!shows_instead("CabinetWClass", "OperationStatusWindow", true));
    }
}
