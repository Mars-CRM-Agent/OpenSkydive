//! A window of our own on its own thread, busy for a while as an editor is during layout.

use super::super::{keyname, post};
use super::*;
use std::sync::mpsc::{channel, Receiver, Sender};
use windows::core::w;
use windows::Win32::UI::Input::KeyboardAndMouse::GetKeyState;

const BUSY: u32 = WM_APP + 1;

/// Sends the HWND, then what each key-down was taken as: (virtual key, Ctrl, Alt), and each typed character.
fn window(tx: Sender<isize>, keys: Sender<(u32, bool, bool)>, chars: Sender<u32>) {
    unsafe {
        let style = WINDOW_STYLE(0);
        let h = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("hold test"), style, 0, 0, 10, 10, None, None, None, None).unwrap();
        tx.send(h.0 as isize).unwrap();
        let mut m = MSG::default();
        while GetMessageW(&mut m, None, 0, 0).as_bool() {
            match m.message {
                BUSY => sleep(Duration::from_millis(m.wParam.0 as u64)),
                WM_KEYDOWN | WM_SYSKEYDOWN => {
                    let _ = keys.send((m.wParam.0 as u32, GetKeyState(0x11) < 0, GetKeyState(0x12) < 0));
                }
                WM_CHAR => {
                    let _ = chars.send(m.wParam.0 as u32);
                }
                WM_CLOSE => break,
                _ => {}
            }
            let _ = TranslateMessage(&m);
        }
        let _ = DestroyWindow(h);
    }
}

fn open() -> (HWND, Receiver<(u32, bool, bool)>, Receiver<u32>) {
    let ((tx, rx), (k, keys), (c, chars)) = (channel(), channel(), channel());
    std::thread::spawn(move || window(tx, k, c));
    (HWND(rx.recv().unwrap() as *mut _), keys, chars)
}

fn letter(keys: &Receiver<(u32, bool, bool)>, vk: u32) -> (bool, bool) {
    loop {
        let (v, ctrl, alt) = keys.recv_timeout(Duration::from_secs(5)).expect("the key never arrived");
        if v == vk {
            return (ctrl, alt);
        }
    }
}

#[test]
fn a_busy_window_still_reads_the_chord_and_types_no_letter() {
    let (h, keys, chars) = open();
    for (spec, vk, want) in [("ctrl+n", 0x4E, (true, false)), ("alt+f", 0x46, (false, true))] {
        for busy in [0, 400] {
            post(h, BUSY, busy, 0).unwrap();
            post::key(h, &keyname::parse(spec).unwrap()).unwrap();
            assert_eq!(letter(&keys, vk), want, "{spec}, busy {busy} ms");
        }
    }
    assert!(chars.try_iter().all(|c| c < 0x20), "a letter was typed");
    post(h, WM_CLOSE, 0, 0).unwrap();
}

#[test]
fn busy_after_the_check_keeps_the_modifier_held() {
    let (h, keys, _chars) = open();
    with_mods(h, &[Mod::Ctrl], || {
        post(h, BUSY, 400, 0)?;
        post(h, WM_KEYDOWN, 0x4E, 1)
    })
    .unwrap();
    assert_eq!(letter(&keys, 0x4E), (true, false));
    post(h, WM_CLOSE, 0, 0).unwrap();
}

#[test]
fn a_window_that_does_not_answer_gets_nothing() {
    let (h, keys, _chars) = open();
    post(h, BUSY, READY.as_millis() as usize + 1500, 0).unwrap();
    sleep(Duration::from_millis(50));
    let e = post::key(h, &keyname::parse("ctrl+n").unwrap()).unwrap_err();
    assert!(e.starts_with("refused:"), "{e}");
    assert!(taken(h, 1, Duration::from_secs(5)));
    assert!(keys.try_recv().is_err(), "a key was sent");
    post(h, WM_CLOSE, 0, 0).unwrap();
}

#[test]
fn edit_readback_verifies_typed_text_and_reports_incomplete() {
    const ES_MULTILINE: u32 = 0x0004;
    const ES_READONLY: u32 = 0x0800;
    let spawn_edit = |extra_style: u32| {
        let (tx, rx) = channel();
        std::thread::spawn(move || unsafe {
            let h = CreateWindowExW(
                WINDOW_EX_STYLE(0), w!("EDIT"), w!(""),
                WINDOW_STYLE(ES_MULTILINE | extra_style),
                0, 0, 200, 100, None, None, None, None,
            ).unwrap();
            tx.send(h.0 as isize).unwrap();
            let mut m = MSG::default();
            while GetMessageW(&mut m, None, 0, 0).as_bool() {
                if m.message == WM_CLOSE { break; }
                let _ = TranslateMessage(&m);
                let _ = DispatchMessageW(&m);
            }
            let _ = DestroyWindow(h);
        });
        HWND(rx.recv().unwrap() as *mut _)
    };

    let writable = spawn_edit(0);
    post::text(writable, "Run 1: hello 冷启动").unwrap();
    post(writable, WM_CLOSE, 0, 0).unwrap();

    let readonly = spawn_edit(ES_READONLY);
    let err = post::text(readonly, "should not land").unwrap_err();
    assert!(err.starts_with("incomplete:"), "{err}");
    post(readonly, WM_CLOSE, 0, 0).unwrap();
}
