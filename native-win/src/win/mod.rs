//! Windows side of the helper: session checks, pipe server, worker thread and the ops.

pub mod active_doc;
pub mod apps;
pub mod args;
pub mod capture;
mod cmdline;
pub mod display;
pub mod encode;
pub mod focus;
pub mod geom;
pub mod launch;
pub mod ocr;
pub mod quit;
pub mod restore;
pub mod pipe;
pub mod printwin;
pub mod protocol;
pub mod router;
pub mod router_input;
pub mod screen;
pub mod session;
pub mod shared;
pub mod uia;
pub mod worker;

pub fn run() -> i32 {
    unsafe {
        let _ = windows::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let user = session::user_name();
    let path = std::env::var("OPENSKYDIVE_NATIVE_SOCK").unwrap_or_else(|_| pipe::default_path(&user));
    let Some(_instance) = session::single_instance(&path) else {
        return 0; // Another helper serves this pipe.
    };
    let mut owners = crate::instance::owner_pids(std::env::var("OPENSKYDIVE_OWNER_PID").ok().as_deref());
    for pid in crate::instance::owner_pids(std::env::var("OPENSKYDIVE_APP_PID").ok().as_deref()) {
        if !owners.contains(&pid) {
            owners.push(pid);
        }
    }
    session::watch_owners(owners);
    display::watch();
    let Some(sid) = session::user_sid() else {
        session::log("cannot read the user SID");
        return 1;
    };
    session::log(&format!(
        "listening on {path} (session {}, interactive {}, integrity {})",
        session::session_id(),
        session::interactive(),
        session::integrity_name(session::own_integrity())
    ));
    let worker = worker::start();
    match pipe::serve(&path, &sid, worker) {
        Ok(()) => 0,
        Err(e) => {
            session::log(&e);
            // A second server on the same pipe means another helper already answers.
            0
        }
    }
}
