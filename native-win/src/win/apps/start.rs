//! Launch and wait for the first window. A stopped request leaves the wait immediately.
use super::{app_from_hwnd, appname, by_aumid, by_handler, by_image, by_path, by_text, geom, make, AppQuery, OpError, ResolvedApp};
use crate::win::launch;
use std::time::{Duration, Instant};

const LAUNCH_WAIT: Duration = Duration::from_secs(12);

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
        if crate::cancel::wait(100).is_err() { break; }
    }
    last
}

pub(super) fn launch_and_wait(q: &AppQuery) -> Result<Option<ResolvedApp>, OpError> {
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
            crate::win::protocol::handler_aumid(scheme).ok_or_else(missing)?;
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
