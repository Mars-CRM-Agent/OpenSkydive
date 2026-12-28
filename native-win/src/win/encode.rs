//! Frames for a live video session (`frame` with `stream: true`): the window scaled to `max_width`
//! and encoded as JPEG (or PNG on request) by the system's WinRT BitmapEncoder, the same reply the
//! macOS helper's stream gives. Other `frame` requests keep the lossless full-size PNG that
//! recognition, marks and pointing work from.

use super::args::{int_of, num_of, str_of, Req};
use crate::error::{OpError, OpResult};
use crate::raster::{fit_width, Bgra};
use base64::Engine;
use serde_json::{json, Value};
use windows::Foundation::PropertyValue;
use windows::Graphics::Imaging::{
    BitmapAlphaMode, BitmapEncoder, BitmapInterpolationMode, BitmapPixelFormat, BitmapPropertySet, BitmapTypedValue,
};
use windows::Storage::Streams::{DataReader, InMemoryRandomAccessStream};
use windows_core::HSTRING;

/// `frame` with `stream: true`, the live video of a run (src/agent/video.js): the macOS helper's stream
/// reply, `{seq, data, mime, width, height, streaming}`, from a single-shot capture (seq 0, so the
/// service compares frames by content). `max_width` (default 1024), `format` ("jpeg", the default,
/// or "png") and `quality` (JPEG, default 0.7) as in StreamPull.swift. Without `stream` a frame stays
/// a full-size lossless PNG.
pub fn live_reply(img: &Bgra, method: &str, req: &Req) -> OpResult {
    let max_width = int_of(req, "max_width").unwrap_or(1024).max(0) as u32;
    let jpeg = str_of(req, "format").unwrap_or("jpeg") != "png";
    let quality = num_of(req, "quality").unwrap_or(0.7);
    let f = live_frame(img, max_width, jpeg, quality)?;
    match json!({ "seq": 0, "data": f.data, "mime": f.mime, "width": f.width, "height": f.height, "streaming": false, "capture": method }) {
        Value::Object(m) => Ok(m),
        _ => unreachable!(),
    }
}

/// One encoded live frame.
pub struct LiveFrame {
    pub data: String,
    pub mime: &'static str,
    pub width: u32,
    pub height: u32,
}

/// `img` scaled down to at most `max_width` wide (0: full size), as base64 JPEG at `quality`
/// (0.1 to 1.0) or PNG.
pub fn live_frame(img: &Bgra, max_width: u32, jpeg: bool, quality: f64) -> Result<LiveFrame, OpError> {
    let (w, h) = fit_width(img.width, img.height, max_width);
    if w == 0 || h == 0 {
        return Err(OpError::Failed("frame: empty window".into()));
    }
    let stream = InMemoryRandomAccessStream::new()?;
    let encoder = if jpeg {
        let opts = BitmapPropertySet::new()?;
        let q = PropertyValue::CreateSingle(quality.clamp(0.1, 1.0) as f32)?;
        opts.Insert(&HSTRING::from("ImageQuality"), &BitmapTypedValue::Create(&q, windows::Foundation::PropertyType::Single)?)?;
        BitmapEncoder::CreateWithEncodingOptionsAsync(BitmapEncoder::JpegEncoderId()?, &stream, &opts)?.join()?
    } else {
        BitmapEncoder::CreateAsync(BitmapEncoder::PngEncoderId()?, &stream)?.join()?
    };
    encoder.SetPixelData(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Ignore, img.width, img.height, 96.0, 96.0, &img.data)?;
    if (w, h) != (img.width, img.height) {
        let t = encoder.BitmapTransform()?;
        t.SetScaledWidth(w)?;
        t.SetScaledHeight(h)?;
        t.SetInterpolationMode(BitmapInterpolationMode::Fant)?;
    }
    encoder.FlushAsync()?.join()?;
    let size = stream.Size()? as u32;
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    reader.LoadAsync(size)?.join()?;
    let mut bytes = vec![0u8; size as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(LiveFrame {
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
        mime: if jpeg { "image/jpeg" } else { "image/png" },
        width: w,
        height: h,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(v: Value) -> Req {
        v.as_object().unwrap().clone()
    }

    fn window(w: u32, h: u32) -> Bgra {
        let data = (0..w * h).flat_map(|i| [(i % w) as u8, (i / w) as u8, 128, 0]).collect();
        Bgra { width: w, height: h, data }
    }

    // v0.1.60 answered a live frame with a full-size PNG only (`png`), which the Doubao session drops.
    #[test]
    fn live_frames_are_jpeg_capped_to_max_width() {
        let img = window(1920, 1080);
        let out = live_reply(&img, "wgc", &req(json!({ "stream": true, "max_width": 1024 }))).unwrap();
        assert_eq!(out["mime"], "image/jpeg");
        assert!(out.get("png").is_none());
        assert_eq!((out["width"].as_u64(), out["height"].as_u64()), (Some(1024), Some(576)));
        let bytes = base64::engine::general_purpose::STANDARD.decode(out["data"].as_str().unwrap()).unwrap();
        assert_eq!(&bytes[..3], &[0xFF, 0xD8, 0xFF], "a JPEG stream");
        assert_eq!(out["seq"], 0);
        assert_eq!(out["streaming"], false);
    }

    #[test]
    fn png_on_request_and_small_windows_keep_their_size() {
        let out = live_reply(&window(300, 200), "wgc", &req(json!({ "stream": true, "format": "png" }))).unwrap();
        assert_eq!(out["mime"], "image/png");
        assert_eq!((out["width"].as_u64(), out["height"].as_u64()), (Some(300), Some(200)));
        let bytes = base64::engine::general_purpose::STANDARD.decode(out["data"].as_str().unwrap()).unwrap();
        assert_eq!(&bytes[1..4], b"PNG");
    }
}
