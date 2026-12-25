//! What an `app` argument names, in the contract's order: an absolute `.exe` path, a URI
//! (`ms-settings:display`), an AppUserModelID, an image name, or the FileDescription / main window
//! title of a running process.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AppQuery {
    /// Absolute path to an executable, as given.
    ExePath(String),
    /// AppUserModelID such as `Microsoft.WindowsCalculator_8wekyb3d8bbwe!App`.
    Aumid(String),
    /// A URI the shell opens with its protocol's app (`ms-settings:display` opens Settings). `scheme`
    /// is lower case, without the colon.
    Uri { uri: String, scheme: String },
    /// The Windows desktop surface (`Progman`/`WorkerW` holding `SHELLDLL_DefView`), never a folder window or taskbar.
    Desktop,
    /// The Windows taskbar (`Shell_TrayWnd`), even when File Explorer folder windows are open.
    Taskbar,
    /// A File Explorer folder window (`CabinetWClass`); opens one when none is open instead of falling back to the taskbar.
    FileExplorer,
    /// Lower-case image name with `.exe` (`notepad` becomes `notepad.exe`). `name` keeps the
    /// original text, which may also be a description or a title (`Calculator`).
    Image { image: String, name: String },
}

/// Snapshot of available Windows shell handles used by `select_shell_window` (pure, unit-testable on any OS).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ShellWindows {
    pub desktop: Option<i64>,
    pub taskbar: Option<i64>,
    pub folder: Option<i64>,
}

/// Outcome of resolving a shell surface query against currently open shell windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellResolution {
    Window(i64),
    LaunchExplorer,
    Missing,
}

/// Pure window-selection policy for `Desktop`, `Taskbar`, and `FileExplorer` (tested with and without open folder windows).
pub fn select_shell_window(q: &AppQuery, w: ShellWindows) -> Option<ShellResolution> {
    match q {
        AppQuery::Desktop => Some(w.desktop.map_or(ShellResolution::Missing, ShellResolution::Window)),
        AppQuery::Taskbar => Some(w.taskbar.map_or(ShellResolution::Missing, ShellResolution::Window)),
        AppQuery::FileExplorer => Some(w.folder.map_or(ShellResolution::LaunchExplorer, ShellResolution::Window)),
        _ => None,
    }
}

pub fn parse(raw: &str) -> Option<AppQuery> {
    let q = raw.trim().trim_matches('"').trim();
    if q.is_empty() {
        return None;
    }
    if is_absolute_path(q) {
        return Some(AppQuery::ExePath(q.to_string()));
    }
    if let Some(scheme) = uri_scheme(q) {
        return Some(AppQuery::Uri { uri: q.to_string(), scheme });
    }
    if q.contains('!') && !q.contains(char::is_whitespace) {
        return Some(AppQuery::Aumid(q.to_string()));
    }
    match q.to_lowercase().as_str() {
        "desktop" | "windows desktop" | "桌面" => return Some(AppQuery::Desktop),
        "taskbar" | "任务栏" => return Some(AppQuery::Taskbar),
        "file explorer" | "文件资源管理器" | "资源管理器" => return Some(AppQuery::FileExplorer),
        _ => {}
    }
    Some(AppQuery::Image { image: image_name(q), name: q.to_string() })
}

/// The scheme of `scheme:rest`: a letter, then letters, digits, `+`, `-` or `.`; two characters at
/// least, so a drive letter (`c:`) is none; no white space anywhere, so a sentence is none.
fn uri_scheme(q: &str) -> Option<String> {
    let (scheme, _) = q.split_once(':')?;
    let mut chars = scheme.chars();
    let first = chars.next()?;
    let ok = first.is_ascii_alphabetic()
        && scheme.len() >= 2
        && chars.all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
        && !q.contains(char::is_whitespace);
    ok.then(|| scheme.to_ascii_lowercase())
}

fn is_absolute_path(q: &str) -> bool {
    let b = q.as_bytes();
    let drive = b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/');
    drive || q.starts_with("\\\\")
}

/// `Notepad` → `notepad.exe`, `CalculatorApp.exe` → `calculatorapp.exe`. Text with spaces
/// still gets a candidate image name; it simply matches no process.
pub fn image_name(q: &str) -> String {
    let lower = q.to_lowercase();
    if lower.ends_with(".exe") {
        lower
    } else {
        format!("{lower}.exe")
    }
}

/// Lower-case file name of a path (`C:\Windows\notepad.exe` → `notepad.exe`).
pub fn image_of_path(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase()
}

/// Case-insensitive match of a running process against the plain-text form of a query:
/// its FileDescription or its main window title, whole text.
pub fn text_matches(query: &str, candidate: &str) -> bool {
    let c = candidate.trim();
    !c.is_empty() && c.to_lowercase() == query.trim().to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exe_paths() {
        assert_eq!(parse("C:\\Windows\\notepad.exe"), Some(AppQuery::ExePath("C:\\Windows\\notepad.exe".into())));
        assert_eq!(parse("\"D:/Apps/x.exe\""), Some(AppQuery::ExePath("D:/Apps/x.exe".into())));
        assert_eq!(parse("\\\\server\\share\\a.exe"), Some(AppQuery::ExePath("\\\\server\\share\\a.exe".into())));
    }

    #[test]
    fn aumids() {
        let a = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
        assert_eq!(parse(a), Some(AppQuery::Aumid(a.into())));
        // An exclamation mark inside a sentence is a title, not an AUMID.
        assert!(matches!(parse("Hello there!"), Some(AppQuery::Image { .. })));
    }

    #[test]
    fn uris() {
        // #195: the planner names a Settings page as ms-settings:<page>; it is no image name.
        assert_eq!(parse("ms-settings:display"), Some(AppQuery::Uri { uri: "ms-settings:display".into(), scheme: "ms-settings".into() }));
        assert_eq!(parse("MS-Settings:"), Some(AppQuery::Uri { uri: "MS-Settings:".into(), scheme: "ms-settings".into() }));
        assert_eq!(parse("ms-photos:viewer?fileName=x"), Some(AppQuery::Uri { uri: "ms-photos:viewer?fileName=x".into(), scheme: "ms-photos".into() }));
        // A drive letter, a clock time or a sentence with a colon is no URI.
        assert!(matches!(parse("C:\\Windows\\notepad.exe"), Some(AppQuery::ExePath(_))));
        assert!(matches!(parse("c:"), Some(AppQuery::Image { .. })));
        assert!(matches!(parse("10:30"), Some(AppQuery::Image { .. })));
        assert!(matches!(parse("Note: draft"), Some(AppQuery::Image { .. })));
    }

    #[test]
    fn image_names() {
        assert_eq!(parse("notepad"), Some(AppQuery::Image { image: "notepad.exe".into(), name: "notepad".into() }));
        assert_eq!(
            parse("CalculatorApp.exe"),
            Some(AppQuery::Image { image: "calculatorapp.exe".into(), name: "CalculatorApp.exe".into() })
        );
        assert_eq!(parse("  "), None);
        assert_eq!(image_of_path("C:\\Windows\\System32\\CharMap.EXE"), "charmap.exe");
    }

    #[test]
    fn shell_surfaces_resolve_distinctly_with_and_without_folder_windows() {
        assert_eq!(parse("Desktop"), Some(AppQuery::Desktop));
        assert_eq!(parse("桌面"), Some(AppQuery::Desktop));
        assert_eq!(parse("Taskbar"), Some(AppQuery::Taskbar));
        assert_eq!(parse("任务栏"), Some(AppQuery::Taskbar));
        assert_eq!(parse("File Explorer"), Some(AppQuery::FileExplorer));
        assert_eq!(parse("文件资源管理器"), Some(AppQuery::FileExplorer));
        assert_eq!(parse("explorer.exe"), Some(AppQuery::Image { image: "explorer.exe".into(), name: "explorer.exe".into() }));

        let with_folder = ShellWindows { desktop: Some(100), taskbar: Some(200), folder: Some(300) };
        assert_eq!(select_shell_window(&AppQuery::Desktop, with_folder), Some(ShellResolution::Window(100)));
        assert_eq!(select_shell_window(&AppQuery::Taskbar, with_folder), Some(ShellResolution::Window(200)));
        assert_eq!(select_shell_window(&AppQuery::FileExplorer, with_folder), Some(ShellResolution::Window(300)));

        let no_folder = ShellWindows { desktop: Some(100), taskbar: Some(200), folder: None };
        assert_eq!(select_shell_window(&AppQuery::Desktop, no_folder), Some(ShellResolution::Window(100)));
        assert_eq!(select_shell_window(&AppQuery::Taskbar, no_folder), Some(ShellResolution::Window(200)));
        assert_eq!(select_shell_window(&AppQuery::FileExplorer, no_folder), Some(ShellResolution::LaunchExplorer));

        let none = ShellWindows::default();
        assert_eq!(select_shell_window(&AppQuery::Desktop, none), Some(ShellResolution::Missing));
        assert_eq!(select_shell_window(&AppQuery::Taskbar, none), Some(ShellResolution::Missing));
        assert_eq!(select_shell_window(&AppQuery::FileExplorer, none), Some(ShellResolution::LaunchExplorer));
    }

    #[test]
    fn descriptions_and_titles() {
        assert!(text_matches("calculator", "Calculator"));
        assert!(text_matches("计算器", " 计算器 "));
        assert!(!text_matches("Calc", "Calculator"));
        assert!(!text_matches("x", ""));
    }
}
