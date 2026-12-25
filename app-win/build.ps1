param(
    [ValidateSet("Debug", "Release")]
    [string]$Configuration = "Release",
    [ValidateSet("x64", "ARM64")]
    [string]$Platform = "x64",
    [switch]$NoPublish,
    [switch]$Clean,
    # Product version (package.json); the update check and the installer read it from the exe.
    [string]$Version = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$proj = Join-Path $root "src\OpenSkydive.Win\OpenSkydive.Win.csproj"
$outDir = Join-Path $root "build"
$rid = if ($Platform -eq "ARM64") { "win-arm64" } else { "win-x64" }
# Assigned, not taken from an if-expression: PowerShell unrolls a one-element array into a string, and
# splatting a string passes its characters.
$versionArgs = @()
if ($Version) { $versionArgs = @("-p:Version=$Version") }
# The commit goes into the informational version ("X.Y.Z+<sha>"): crash reports name it as their build, and the
# PDB archived below for it turns their frames back into lines (docs/crash-symbols.md).
# Without git (or a checkout git refuses) the build is named by its version alone.
$commit = ""
try { $commit = (& git -C $root rev-parse HEAD 2>$null) } catch { }
if ($commit -match '^[0-9a-f]{40} $versionArgs += "-p:SourceRevisionId=$commit" }

if ($Clean) {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $outDir
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $root "src\OpenSkydive.Win\bin")
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $root "src\OpenSkydive.Win\obj")
}

Write-Host "==> Restoring OpenSkydive.Win ($rid)..."
dotnet restore $proj -r $rid
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Building OpenSkydive.Win ($Configuration|$Platform)..."
dotnet build $proj -c $Configuration -p:Platform=$Platform --no-restore @versionArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not $NoPublish) {
    Write-Host "==> Publishing self-contained to $outDir..."
    dotnet publish $proj -c $Configuration -r $rid -p:Platform=$Platform `
        -p:SelfContained=true -p:WindowsAppSDKSelfContained=true `
        --no-restore -o $outDir @versionArgs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    # WinUI.LiquidGlass's native DLLs link the Visual C++ runtime, which a clean Windows lacks: ship it app-local
    # (Microsoft's redistributable files). Without them the app still runs and keeps the blur-only glass.
    foreach ($dll in "msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll") {
        $src = Join-Path $env:SystemRoot "System32\$dll"
        if ($Platform -eq "x64" -and (Test-Path $src)) { Copy-Item $src $outDir -Force }
        else { Write-Warning "$dll not shipped: liquid glass needs the Visual C++ runtime on the target PC" }
    }
    Write-Host "==> Published: $(Join-Path $outDir 'OpenSkydive.exe')"
    # Symbols per build: the PDBs of this publish, under OPENSKYDIVE_SYMBOLS_DIR (default %LOCALAPPDATA%\OpenSkydive\symbols).
    $symRoot = if ($env:OPENSKYDIVE_SYMBOLS_DIR) { $env:OPENSKYDIVE_SYMBOLS_DIR } else { Join-Path $env:LOCALAPPDATA "OpenSkydive\symbols" }
    $ver = (Get-Item (Join-Path $outDir 'OpenSkydive.dll')).VersionInfo.ProductVersion
    $build = if ($ver -match '\+([0-9a-f]{12})') { $Matches[1] } else { $ver }
    $symDir = Join-Path $symRoot "windows\$($ver.Split('+')[0])-$build-$($Configuration.ToLower())"
    New-Item -ItemType Directory -Force $symDir | Out-Null
    Copy-Item (Join-Path $outDir 'OpenSkydive*.pdb') $symDir -Force
    Write-Host "==> Symbols: $symDir"
}
) { $versionArgs += "-p:SourceRevisionId=$commit" }

if ($Clean) {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $outDir
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $root "src\OpenSkydive.Win\bin")
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $root "src\OpenSkydive.Win\obj")
}

Write-Host "==> Restoring OpenSkydive.Win ($rid)..."
dotnet restore $proj -r $rid
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> Building OpenSkydive.Win ($Configuration|$Platform)..."
dotnet build $proj -c $Configuration -p:Platform=$Platform --no-restore @versionArgs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not $NoPublish) {
    Write-Host "==> Publishing self-contained to $outDir..."
    dotnet publish $proj -c $Configuration -r $rid -p:Platform=$Platform `
        -p:SelfContained=true -p:WindowsAppSDKSelfContained=true `
        --no-restore -o $outDir @versionArgs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    # WinUI.LiquidGlass's native DLLs link the Visual C++ runtime, which a clean Windows lacks: ship it app-local
    # (Microsoft's redistributable files). Without them the app still runs and keeps the blur-only glass.
    foreach ($dll in "msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll") {
        $src = Join-Path $env:SystemRoot "System32\$dll"
        if ($Platform -eq "x64" -and (Test-Path $src)) { Copy-Item $src $outDir -Force }
        else { Write-Warning "$dll not shipped: liquid glass needs the Visual C++ runtime on the target PC" }
    }
    Write-Host "==> Published: $(Join-Path $outDir 'OpenSkydive.exe')"
    # Symbols per build: the PDBs of this publish, under OPENSKYDIVE_SYMBOLS_DIR (default %LOCALAPPDATA%\OpenSkydive\symbols).
    $symRoot = if ($env:OPENSKYDIVE_SYMBOLS_DIR) { $env:OPENSKYDIVE_SYMBOLS_DIR } else { Join-Path $env:LOCALAPPDATA "OpenSkydive\symbols" }
    $ver = (Get-Item (Join-Path $outDir 'OpenSkydive.dll')).VersionInfo.ProductVersion
    $build = if ($ver -match '\+([0-9a-f]{12})') { $Matches[1] } else { $ver }
    $symDir = Join-Path $symRoot "windows\$($ver.Split('+')[0])-$build-$($Configuration.ToLower())"
    New-Item -ItemType Directory -Force $symDir | Out-Null
    Copy-Item (Join-Path $outDir 'OpenSkydive*.pdb') $symDir -Force
    Write-Host "==> Symbols: $symDir"
}
