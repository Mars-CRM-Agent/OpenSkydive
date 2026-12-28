//! One picture of a whole display for a task the user speaks (src/apps/screen-picture.js). It is copied from the screen,
//! blacked out, scaled and encoded in memory: nothing is written to disk, and the picture without its black parts never
//! leaves this process. The Mac helper's twin is DisplayCapture.swift.

use crate::error::OpError;
use crate::raster::Bgra;
use base64::Engine;
use serde_json::{json, Map, Value};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, SRCCOPY,
};

type Rect = [i32; 4];

fn rect(v: &Value) -> Option<Rect> {
    let a = v.as_array().filter(|a| a.len() == 4)?;
    let mut r = [0; 4];
    for (i, x) in a.iter().enumerate() {
        r[i] = x.as_f64()?.round() as i32;
    }
    Some(r)
}

/// {display: [x, y, width, height], black: [[...]], max_width, quality} -> {jpeg, width, height}, physical pixels.
pub fn reply(req: &Map<String, Value>) -> Result<Map<String, Value>, OpError> {
    let bad = || OpError::InvalidArgs("display and black take [x, y, width, height]".into());
    let d = req.get("display").and_then(rect).ok_or_else(bad)?;
    let black = match req.get("black") {
        Some(Value::Array(l)) => l.iter().map(rect).collect::<Option<Vec<_>>>().ok_or_else(bad)?,
        None => vec![],
        _ => return Err(bad()),
    };
    let width = req.get("max_width").and_then(Value::as_u64).unwrap_or(1280).clamp(1, 16384) as u32;
    let quality = (req.get("quality").and_then(Value::as_f64).unwrap_or(0.7).clamp(0.1, 1.0) * 100.0).round() as u8;
    let mut img = copy(d)?;
    for r in &black {
        // A few pixels more on each side: scaling mixes neighbouring pixels.
        img.fill_black(r[0] - d[0] - 3, r[1] - d[1] - 3, r[2] + 6, r[3] + 6);
    }
    let img = img.scaled_to(width);
    let jpeg = img.jpeg(quality).map_err(OpError::Failed)?;
    match json!({ "jpeg": base64::engine::general_purpose::STANDARD.encode(jpeg), "width": img.width, "height": img.height }) {
        Value::Object(m) => Ok(m),
        _ => unreachable!(),
    }
}

fn copy([x, y, w, h]: Rect) -> Result<Bgra, OpError> {
    if w <= 0 || h <= 0 || w > 16384 || h > 16384 {
        return Err(OpError::InvalidArgs("the display has no size".into()));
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
                let img = BitBlt(mem, 0, 0, w, h, Some(screen), x, y, SRCCOPY | CAPTUREBLT).map(|_| {
                    let src = std::slice::from_raw_parts(bits as *const u8, w as usize * h as usize * 4);
                    Bgra::from_rows(w as u32, h as u32, w as usize * 4, src)
                });
                SelectObject(mem, old);
                let _ = DeleteObject(dib.into());
                img.map_err(Into::into)
            }
            Err(e) => Err(e.into()),
        };
        let _ = DeleteDC(mem);
        ReleaseDC(None, screen);
        out
    }
}
