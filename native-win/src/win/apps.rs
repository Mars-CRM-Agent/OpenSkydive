//! Resolves an `app` argument to a running process and its main window, launching the app in
//! the background when it is not running (docs/windows-executor.md, "What `app` names").

use super::shared::GATE;
use super::{focus, geom, launch, session};
use crate::appname::{self, AppQuery, ShellResolution, ShellWindows};
use crate::binding;
use crate::error::OpError;
use std::time::{Duration, Instant};
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HWND};

use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

#[derive(Debug, Clone)]
pub struct ResolvedApp {
    pub pid: u32,
    /// Main top-level window (a UWP app's ApplicationFrameWindow), if it has one.
    pub hwnd: Option<HWND>,
    /// Lower-case image name, `calculatorapp.exe`.
    pub image: String,
    /// A launch took the foreground (and the helper tried to give it back).
    pub focus_taken: bool,
    /// The window the request named with `bind` (resolve_bound), which replies name again.
    pub bound: Option<HWND>,
}

const LAUNCH_WAIT: Duration = Duration::from_secs(12);

pub fn processes() -> Vec<(u32, String)> {
    let mut out = Vec::new();
    let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else { return out };
    let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    let mut ok = unsafe { Process32FirstW(snap, &mut e) }.is_ok();
    while ok {
        let n = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
        out.push((e.th32ProcessID, String::from_utf16_lossy(&e.szExeFile[..n]).to_lowercase()));
        ok = unsafe { Process32NextW(snap, &mut e) }.is_ok();
    }
    let _ = unsafe { CloseHandle(snap) };
    out
}

pub fn aumid_of(pid: u32) -> Option<String> {
    let p = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = vec![0u16; 512];
    let mut len = buf.len() as u32;
    let r = unsafe { GetApplicationUserModelId(p, &mut len, Some(PWSTR(buf.as_mut_ptr()))) };
    let _ = unsafe { CloseHandle(p) };
    (r.0 == 0 && len > 1).then(|| String::from_utf16_lossy(&buf[..len as usize - 1]))
}

fn make(pid: u32, image: String) -> ResolvedApp {
    ResolvedApp { pid, hwnd: geom::main_window(pid), image, focus_taken: false, bound: None }
}

/// Among candidate pids: one with an app window beats one without, and one we can drive
/// (integrity not above ours) beats an elevated one; ties go to the one whose window is in front.
fn pick(cands: Vec<(u32, String)>) -> Option<ResolvedApp> {
    let own = session::own_integrity();
    let mut best: Option<(u8, ResolvedApp)> = None;
    let z = if cands.len() > 1 { geom::front_order() } else { Default::default() };
    for (pid, image) in binding::front_first(cands, |p| z.get(&p).copied()) {
        let app = make(pid, image);
        let drivable = session::integrity_of(pid).is_some_and(|r| r <= own);
        let rank = 2 * app.hwnd.is_some() as u8 + drivable as u8;
        if best.as_ref().is_none_or(|(r, _)| rank > *r) {
            best = Some((rank, app));
        }
        if rank == 3 {
            break;
        }
    }
    best.map(|(_, a)| a)
}

fn by_image(image: &str) -> Option<ResolvedApp> {
    pick(processes().into_iter().filter(|(_, i)| i == image).collect())
}

fn by_path(path: &str) -> Option<ResolvedApp> {
    let want = path.replace('/', "\\").to_lowercase();
    let image = appname::image_of_path(path);
    let cands = processes()
        .into_iter()
        .filter(|(pid, i)| *i == image && geom::image_path(*pid).is_some_and(|p| p.to_lowercase() == want))
        .collect();
    pick(cands)
}

/// Processes that own an app window are checked first: reading every process's AUMID is slow.
fn by_aumid(aumid: &str) -> Option<ResolvedApp> {
    let is = |pid: u32| aumid_of(pid).is_some_and(|a| a.eq_ignore_ascii_case(aumid));
    let all = processes();
    let owners: std::collections::HashSet<u32> =
        geom::top_windows().into_iter().filter(|&h| geom::is_app_window(h)).map(geom::owner_pid).collect();
    let with_window: Vec<_> = all.iter().filter(|(p, _)| owners.contains(p) && is(*p)).cloned().collect();
    if !with_window.is_empty() {
        return pick(with_window);
    }
    pick(all.into_iter().filter(|(p, _)| !owners.contains(p) && is(*p)).collect())
}

/// A running app whose main window title or FileDescription is the query text.
fn by_text(name: &str) -> Option<ResolvedApp> {
    let images: std::collections::HashMap<u32, String> = processes().into_iter().collect();
    let mut seen = std::collections::HashSet::new();
    for h in geom::top_windows() {
        if !geom::is_app_window(h) {
            continue;
        }
        let pid = geom::owner_pid(h);
        if !seen.insert(pid) {
            continue;
        }
        let desc = geom::image_path(pid).and_then(|p| geom::file_description(&p)).unwrap_or_default();
        if appname::text_matches(name, &geom::title(h)) || appname::text_matches(name, &desc) {
            return Some(make(pid, images.get(&pid).cloned().unwrap_or_default()));
        }
    }
    None
}

/// The running app a URI opens (its protocol's packaged app), whatever page it shows. A high-risk
/// app is never one: the service checks names, and a URI does not name the app it opens.
fn by_handler(scheme: &str) -> Option<ResolvedApp> {
    by_aumid(&super::protocol::handler_aumid(scheme)?).filter(|a| !crate::input::is_high_risk(&a.image))
}

fn wait_for(find: impl Fn() -> Option<ResolvedApp>) -> Option<ResolvedApp> {
    let start = Instant::now();
    let mut last = None;
    while start.elapsed() < LAUNCH_WAIT {
        if let Some(a) = find() {
            if a.hwnd.is_some() {
                return Some(a);
            }
            last = Some(a);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    last
}

fn shell_windows() -> ShellWindows {
    ShellWindows {
        desktop: geom::desktop().map(geom::hwnd_id),
        taskbar: geom::taskbar().map(geom::hwnd_id),
        folder: geom::explorer_folder_window().map(geom::hwnd_id),
    }
}

fn app_from_hwnd(h: HWND) -> ResolvedApp {
    let pid = geom::raw_pid(h);
    ResolvedApp { pid, hwnd: Some(h), image: "explorer.exe".into(), focus_taken: false, bound: None }
}

fn running(q: &AppQuery) -> Option<ResolvedApp> {
    if let Some(res) = appname::select_shell_window(q, shell_windows()) {
        return match res {
            ShellResolution::Window(id) => Some(app_from_hwnd(geom::hwnd_from(id))),
            ShellResolution::LaunchExplorer | ShellResolution::Missing => None,
        };
    }
    match q {
        AppQuery::ExePath(p) => by_path(p),
        AppQuery::Aumid(a) => by_aumid(a),
        AppQuery::Uri { scheme, .. } => by_handler(scheme),
        AppQuery::Image { image, name } => {
            let img = by_image(image);
            if img.as_ref().is_some_and(|a| a.hwnd.is_some()) { img } else { by_text(name).or(img) }
        }
        AppQuery::Desktop | AppQuery::Taskbar | AppQuery::FileExplorer => None,
    }
}

/// The window a run is bound to (`bind`: the `bound` of an earlier reply) while it is still an app
/// window of the same process, else "gone": never another window (src/executor/native/bind.js). A
/// window of another kind in front of it in that process (a copy or conflict dialog) is shown.
pub fn resolve_bound(raw: &str, id: i64, pid: u32) -> Result<ResolvedApp, OpError> {
    let h = geom::hwnd_from(id);
    if !geom::is_window(h) || !geom::is_app_window(h) || geom::owner_pid(h) != pid {
        return Err(OpError::NotFound(format!("bound window {id} of {raw} is gone")));
    }
    let image = geom::image_path(pid)
        .map(|p| appname::image_of_path(&p))
        .or_else(|| processes().into_iter().find(|(p, _)| *p == pid).map(|(_, i)| i))
        .unwrap_or_default();
    let hwnd = match geom::main_window(pid) {
        Some(f) if geom::base_window(f) != Some(h) && binding::shows_instead(&geom::class_name(h), &geom::class_name(f), geom::minimized(f)) => f,
        _ => geom::with_dialog(h, pid),
    };
    Ok(ResolvedApp { pid, hwnd: Some(hwnd), image, focus_taken: false, bound: Some(h) })
}

/// The running app `raw` names, never launching it (the `pid` and `quit` ops).
pub fn find_running(raw: &str) -> Result<Option<ResolvedApp>, OpError> {
    let q = appname::parse(raw).ok_or_else(|| OpError::InvalidArgs("missing app".into()))?;
    Ok(running(&q))
}

/// The running app `q` names when it has a window to act on (Ok), else the windowless process
/// that is running, if any (Err).
fn ready(q: &AppQuery) -> Result<ResolvedApp, Option<ResolvedApp>> {
    match running(q) {
        Some(a) if a.hwnd.is_some() => Ok(a),
        // The shell with no folder window open: its taskbar is the window (doctor's probe).
        Some(mut a) if a.image == "explorer.exe" => {
            a.hwnd = geom::taskbar().filter(|&h| geom::raw_pid(h) == a.pid);
            if a.hwnd.is_some() { Ok(a) } else { Err(Some(a)) }
        }
        other => Err(other),
    }
}

pub fn resolve(raw: &str) -> Result<ResolvedApp, OpError> {
    let q = appname::parse(raw).ok_or_else(|| OpError::InvalidArgs("missing app".into()))?;
    if let Some(res) = appname::select_shell_window(&q, shell_windows()) {
        match res {
            ShellResolution::Window(id) => return Ok(app_from_hwnd(geom::hwnd_from(id))),
            ShellResolution::Missing => {
                return Err(OpError::NotFound(format!("{raw} window is not available; observe a specific app or use full-screen capture")));
            }
            ShellResolution::LaunchExplorer => {}
        }
    }
    if let Ok(a) = ready(&q) {
        return Ok(a);
    }
    // A launch may take the foreground: it runs alone, and once alone the app is looked for again,
    // since another request may have started it meanwhile (two cursors never start it twice).
    let _alone = GATE.exclusive();
    // A running app without a window (File Explorer's shell process, a tray app) is started
    // again, which opens its window.
    let windowless = match ready(&q) {
        Ok(a) => return Ok(a),
        Err(w) => w,
    };
    let before = focus::snapshot();
    let launched = launch_and_wait(&q);
    let mut app = match (launched, windowless) {
        (Ok(Some(a)), _) => a,
        (_, Some(a)) => a,
        (Ok(None), None) => return Err(OpError::NotFound(format!("{raw} started but showed no window"))),
        (Err(e), None) => return Err(e),
    };
    if focus::snapshot().foreground != before.foreground {
        focus::restore(&before);
        app.focus_taken = true;
    }
    Ok(app)
}

fn launch_and_wait(q: &AppQuery) -> Result<Option<ResolvedApp>, OpError> {
    Ok(match q {
        AppQuery::ExePath(p) => {
            let pid = launch::shell_execute(p)?;
            let image = appname::image_of_path(p);
            // A launcher (剪映's Apps\\JianyingPro.exe) starts the real app from another folder and
            // exits: a windowed process with the same image name is that app.
            wait_for(|| {
                pid.and_then(|pid| geom::main_window(pid).map(|_| make(pid, image.clone())))
                    .or_else(|| by_path(p))
                    .or_else(|| by_image(&image).filter(|a| a.hwnd.is_some()))
            })
        }
        AppQuery::Aumid(a) => {
            let pid = launch::activate_aumid(a)?;
            wait_for(|| by_aumid(a).or_else(|| geom::main_window(pid).map(|_| make(pid, String::new()))))
        }
        // The shell opens the URI with its packaged app, whose window is then the one to find. A URI
        // without one is not opened: the shell would ask which app to use, or start one we never find.
        AppQuery::Uri { uri, scheme } => {
            let missing = || OpError::NotFound(format!("no running app or program named {uri}"));
            super::protocol::handler_aumid(scheme).ok_or_else(missing)?;
            launch::shell_execute(uri).map_err(|_| missing())?;
            wait_for(|| by_handler(scheme))
        }
        AppQuery::FileExplorer => {
            launch::shell_execute("explorer.exe").map_err(|_| OpError::NotFound("failed to launch File Explorer".into()))?;
            wait_for(|| geom::explorer_folder_window().map(app_from_hwnd))
        }
        AppQuery::Desktop | AppQuery::Taskbar => None,
        AppQuery::Image { image, name } => {
            launch::shell_execute(name).map_err(|_| OpError::NotFound(format!("no running app or program named {name}")))?;
            wait_for(|| by_image(image).filter(|a| a.hwnd.is_some()).or_else(|| by_text(name)))
        }
    })
}

/// Top-level app windows of `bound`'s class in processes of `image`, front first (binding::same_kind).
/// The window of the app's kind (same_kind_windows) titled `want`, or titled `want` and more after a space.
pub fn titled_window(app: &ResolvedApp, want: &str) -> Result<HWND, OpError> {
    let base = app.bound.or_else(|| app.hwnd.and_then(geom::base_window)).ok_or_else(|| OpError::NotFound(format!("no window for {}", app.image)))?;
    let titled: Vec<(HWND, String)> = same_kind_windows(base, &app.image).into_iter().map(|(w, _)| geom::hwnd_from(w)).map(|h| (h, geom::title(h))).collect();
    let pick = |exact: bool| titled.iter().find(|(_, t)| if exact { t == want } else { t.starts_with(&format!("{want} ")) }).map(|(h, _)| *h);
    pick(true).or_else(|| pick(false)).ok_or_else(|| OpError::NotFound(format!("{} has no window titled \"{want}\"", app.image)))
}

pub fn same_kind_windows(bound: HWND, image: &str) -> Vec<(i64, u32)> {
    let pids: std::collections::HashSet<u32> =
        processes().into_iter().filter(|(_, i)| i.eq_ignore_ascii_case(image)).map(|(p, _)| p).collect();
    let class = geom::class_name(bound);
    let wins: Vec<(i64, u32, String)> = geom::top_windows()
        .into_iter()
        .filter(|&h| geom::is_app_window(h))
        .map(|h| (geom::hwnd_id(h), geom::owner_pid(h), geom::class_name(h)))
        .collect();
    binding::same_kind(wins.iter().map(|(i, p, c)| (*i, *p, c.as_str())), &class, |p| pids.contains(&p))
}
