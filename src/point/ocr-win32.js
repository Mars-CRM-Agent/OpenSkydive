// Words on the look's picture for the screen board (snap.js) on Windows: Windows.Media.Ocr in one hidden PowerShell
// process, the first installed of zh-Hans, zh-Hant, en (each reads Latin text too). Each line with a box per word
// (Chinese comes back one character a word), in picture pixels, top-left origin. Runs while the planner thinks.
import { execFile } from "node:child_process";
import { psError } from "./paste-win32.js";

const PS = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$a = $env:OSD_OCR_ARGS | ConvertFrom-Json
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); [void]$task.Wait(-1); $task.Result }
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($a.path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
# Small print reads far better enlarged: up to about 2560 px wide (under the engine's MaxImageDimension), boxes scaled back.
$k = [Math]::Max(1.0, [Math]::Min(2.0, 2560.0 / $dec.PixelWidth))
$tf = New-Object Windows.Graphics.Imaging.BitmapTransform
$tf.ScaledWidth = [uint32][Math]::Round($dec.PixelWidth * $k); $tf.ScaledHeight = [uint32][Math]::Round($dec.PixelHeight * $k); $tf.InterpolationMode = 'Fant'
$bmp = Await ($dec.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, $tf, [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
$langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
$engine = $null
foreach ($want in @('zh-hans', 'zh-cn', 'zh-hant', 'zh-tw', 'en')) { $l = $langs | Where-Object { $_.LanguageTag.ToLower().StartsWith($want) } | Select-Object -First 1; if ($l) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l); break } }
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
$res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
$out = foreach ($line in $res.Lines) {
  $tokens = @(foreach ($w in $line.Words) { , @($w.Text, [int]($w.BoundingRect.X / $k), [int]($w.BoundingRect.Y / $k), [int]($w.BoundingRect.Width / $k), [int]($w.BoundingRect.Height / $k)) })
  @{ text = (($line.Words | ForEach-Object { $_.Text }) -join ' '); tokens = $tokens }
}
ConvertTo-Json -InputObject @($out) -Depth 5 -Compress
`;

const encoded = () => Buffer.from(PS, "utf16le").toString("base64");

/** [{text, tokens: [[text, x, y, w, h], ...]}] for the PNG at `file`. */
export function ocrWin32(file, _w, _h, run = execFile) {
  const env = { ...process.env, OSD_OCR_ARGS: JSON.stringify({ path: file }) };
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded()];
  return new Promise((ok, fail) => {
    run("powershell.exe", args, { env, timeout: 20000, windowsHide: true, maxBuffer: 8 << 20 }, (e, out, err) => {
      if (e) return fail(new Error(`ocr: ${psError(err) || e.message}`));
      try { ok(JSON.parse(String(out).trim() || "[]")); } catch (x) { fail(new Error(`ocr: ${x.message}`)); }
    });
  });
}
