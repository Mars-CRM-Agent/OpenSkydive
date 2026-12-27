//! PrintWindow fallback capture (PW_RENDERFULLCONTENT), covering the full window rect.

use crate::error::OpError;
use crate::raster::Bgra;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, ROP_CODE, SRCCOPY,
};
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};

const PW_RENDERFULLCONTENT: u32 = 2;

pub fn print_window(hwnd: HWND, wr: RECT) -> Result<Bgra, OpError> {
    capture_dc(wr.right - wr.left, wr.bottom - wr.top, |_screen, mem| {
        unsafe { PrintWindow(hwnd, mem, PRINT_WINDOW_FLAGS(PW_RENDERFULLCONTENT)).as_bool() }
    }, "PrintWindow failed")
}

/// Read-only screen capture of a physical-pixel rectangle via BitBlt from the desktop DC.
/// Works for elevated windows visible on screen without elevating the helper.
pub fn capture_screen(rect: RECT) -> Result<Bgra, OpError> {
    capture_dc(rect.right - rect.left, rect.bottom - rect.top, |screen, mem| {
        unsafe {
            BitBlt(mem, 0, 0, rect.right - rect.left, rect.bottom - rect.top, Some(screen), rect.left, rect.top, ROP_CODE(SRCCOPY.0 | CAPTUREBLT.0)).is_ok()
        }
    }, "screen BitBlt failed")
}

fn capture_dc(w: i32, h: i32, paint: impl FnOnce(windows::Win32::Graphics::Gdi::HDC, windows::Win32::Graphics::Gdi::HDC) -> bool, err: &str) -> Result<Bgra, OpError> {
    if w <= 0 || h <= 0 {
        return Err(OpError::Failed("window has no size".into()));
    }
    unsafe {
        let screen = GetDC(None);
        let mem = CreateCompatibleDC(Some(screen));
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let out = match CreateDIBSection(Some(mem), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(dib) => {
                let old = SelectObject(mem, dib.into());
                let ok = paint(screen, mem);
                let img = ok.then(|| {
                    let src = std::slice::from_raw_parts(bits as *const u8, (w * h * 4) as usize);
                    Bgra::from_rows(w as u32, h as u32, (w * 4) as usize, src)
                });
                SelectObject(mem, old);
                let _ = DeleteObject(dib.into());
                img.ok_or_else(|| OpError::Failed(err.into()))
            }
            Err(e) => Err(e.into()),
        };
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
        out
    }
}
