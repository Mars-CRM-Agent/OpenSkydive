# The visibility preflight that ran at 20:37 on 2026-12-24 and judged a visible page hidden, kept as a counter-example
# for pslint.js (test/desk-checks.test.js). Verbatim but for the paths, which are placeholders; never run it.
$ErrorActionPreference = 'Continue'
$B = 'C:\src\osd-board'; $W = "$B-run"; $P = "$W\preflight"; New-Item -ItemType Directory -Force $P | Out-Null
$ok = $false
if ($edge) {
  [void][F]::SetWindowPos($edge.MainWindowHandle, [IntPtr](-1), 0, 0, 0, 0, 0x13); Start-Sleep 2
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height); $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size); $g.Dispose(); $bmp.Save("$P\still.png", [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  Set-Location $B
  $js = 'import { ocrWin32 } from "file:///C:/src/osd-board/src/point/ocr-win32.js"; const r = await ocrWin32(process.argv[2]); console.log(JSON.stringify(r).includes("多边形") ? "VISIBLE" : "HIDDEN " + JSON.stringify(r).slice(0, 300));'
  $js | Out-File -Encoding utf8 "$P\ocr.mjs"
  $r = & node "$P\ocr.mjs" "$P\still.png"; "preflight ocr: $r"; $ok = "$r".StartsWith('VISIBLE')
} else { "preflight: this test's Edge window did not open" }
if ($ok) { exit 0 } else { exit 3 }
