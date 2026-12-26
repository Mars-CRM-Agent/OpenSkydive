//! Window binding, the platform-neutral part (docs/windows-executor.md, "Window binding"). A run
//! works in one window of an app: the helper names the window a read used (`bound`) and later ops
//! carry it (`bind`), so another window of the same app (a second File Explorer folder window, in
//! its own explorer.exe process) never takes the run's keys and clicks.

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

/// The app windows a read lists (`windows`), front first: those of the bound window's kind (class)
/// in any process of the app. The service follows the front one after its own action opened it
/// (src/executor/native/bind.js); a dialog or progress window is of another kind and never listed.
/// `wins` is (id, pid, class) in z-order.
pub fn same_kind<'a>(wins: impl IntoIterator<Item = (i64, u32, &'a str)>, class: &str, is_app: impl Fn(u32) -> bool) -> Vec<(i64, u32)> {
    wins.into_iter().filter(|(_, pid, c)| *c == class && is_app(*pid)).map(|(id, pid, _)| (id, pid)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_list_windows_of_the_bound_kind_front_first() {
        let z = [(9, 41, "CabinetWClass"), (8, 41, "OperationStatusWindow"), (7, 40, "CabinetWClass"), (6, 50, "Notepad")];
        assert_eq!(same_kind(z, "CabinetWClass", |p| p == 40 || p == 41), vec![(9, 41), (7, 40)]);
    }

    #[test]
    fn processes_with_the_frontmost_window_come_first() {
        // Toolhelp lists the older Downloads process (pid 10) first; the run's window (pid 20) is in front.
        let z = |pid: u32| match pid { 10 => Some(7), 20 => Some(2), _ => None };
        let got: Vec<u32> = front_first(vec![(5, ()), (10, ()), (20, ()), (30, ())], z).into_iter().map(|c| c.0).collect();
        assert_eq!(got, vec![20, 10, 5, 30]);
    }

    #[test]
    fn the_notepad_in_front_wins_whichever_process_is_older() {
        // Issue #252: two notepad.exe processes; Toolhelp lists the older one (pid 265716, a window
        // with text) before the new blank one (pid 34800). Ties used to keep the first listed.
        let order = |front: u32, back: u32| move |pid: u32| match pid {
            p if p == front => Some(3),
            p if p == back => Some(9),
            _ => None,
        };
        let listed = || vec![(265716, ()), (34800, ())];
        let first = |z| front_first(listed(), z)[0].0;
        assert_eq!(first(order(34800, 265716)), 34800, "the new window in front");
        assert_eq!(first(order(265716, 34800)), 265716, "the old window in front");
    }

    #[test]
    fn another_folder_window_never_replaces_the_bound_one() {
        assert!(!shows_instead("CabinetWClass", "CabinetWClass", false));
        assert!(shows_instead("CabinetWClass", "OperationStatusWindow", false));
        assert!(!shows_instead("CabinetWClass", "OperationStatusWindow", true));
    }
}
