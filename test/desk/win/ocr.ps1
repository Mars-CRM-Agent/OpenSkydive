# Windows OCR (Windows.Media.Ocr) for desk tests, as the screen board reads its looks (src/point/ocr-win32.js on the
# screen-board branch): zh-Hans first, small print enlarged. Works without a desktop (session 0), so the same code
# checks a saved still before a test queues and the live screen during its preflight.
function Read-DeskText([string]$Png) {
  $Png = (Resolve-Path -LiteralPath $Png).ProviderPath # WinRT opens absolute paths only
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
  $await = { param($op, [Type]$kind) $task = $asTask.MakeGenericMethod($kind).Invoke($null, @($op)); [void]$task.Wait(-1); $task.Result }
  $sf = & $await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Png)) ([Windows.Storage.StorageFile])
  $stream = & $await ($sf.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $dec = & $await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $k = [Math]::Max(1.0, [Math]::Min(2.0, 2560.0 / $dec.PixelWidth))
  $tf = New-Object Windows.Graphics.Imaging.BitmapTransform
  $tf.ScaledWidth = [uint32][Math]::Round($dec.PixelWidth * $k); $tf.ScaledHeight = [uint32][Math]::Round($dec.PixelHeight * $k); $tf.InterpolationMode = 'Fant'
  $soft = & $await ($dec.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, $tf, [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
  $engine = $null
  foreach ($tag in @('zh-hans', 'zh-cn', 'zh-hant', 'zh-tw', 'en')) { $lang = $langs | Where-Object { $_.LanguageTag.ToLower().StartsWith($tag) } | Select-Object -First 1; if ($lang) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang); break } }
  if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
  $res = & $await ($engine.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])
  $stream.Dispose()
  @(foreach ($ln in $res.Lines) { $words = @($ln.Words); $box = $words[0].BoundingRect; @{ text = (($words | ForEach-Object { $_.Text }) -join ' '); x = [int]($box.X / $k); y = [int]($box.Y / $k) } })
}

# Whether the words are on the picture. Windows OCR returns Chinese one character a word ("多 边 形"), so both sides
# lose their whitespace before the comparison (test/desk/pslint.js normaliseOcr does the same on the Mac).
function ConvertTo-DeskPlain([string]$Text) { ($Text -replace '\s+', '') -replace '，', ',' -replace '（', '(' -replace '）', ')' -replace '：', ':' }
function Test-DeskText([string]$Png, [string]$Want) {
  $lines = @(Read-DeskText $Png)
  $plain = ConvertTo-DeskPlain (($lines | ForEach-Object { $_.text }) -join '')
  @{ ok = ($plain.Contains((ConvertTo-DeskPlain $Want))); lines = $lines.Count; head = ($plain.Substring(0, [Math]::Min(120, $plain.Length))) }
}
