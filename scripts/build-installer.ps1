<#
.SYNOPSIS
Builds the koolGee Windows installer (koolGee-Setup-<version>.exe) from the two wheels.

.DESCRIPTION
Stages a self-contained Python (a standalone build fetched by uv) with koolGee, the
Course Kit and pywebview installed in it, then packs it with Inno Setup.
Needs uv and Inno Setup 6 (ISCC.exe). Build the wheels first, into -Wheels:
    cd extension; jlpm install; jlpm build; cd ..
    python -m build --wheel --outdir dist extension
    python -m build --wheel --outdir dist distribution
    powershell -File scripts/build-installer.ps1

.PARAMETER Wheels
Folder holding koolgee-*.whl and jupyterlab_course_kit-*.whl. Default: dist
.PARAMETER Out
Folder for the finished installer. Default: dist
.PARAMETER PythonVersion
The Python bundled in the installer. Default: 3.12
.PARAMETER Iscc
Path to ISCC.exe, when it is not in a standard place or on PATH.
#>
param(
    [string]$Wheels = "dist",
    [string]$Out = "dist",
    [string]$PythonVersion = "3.12",
    [string]$Iscc = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Find-Wheel([string]$Pattern) {
    $found = @(Get-ChildItem -Path $Wheels -Filter $Pattern | Sort-Object LastWriteTime -Descending)
    if (-not $found) { throw "No $Pattern in $Wheels. Build the wheels first." }
    return $found[0].FullName
}
$appWheel = Find-Wheel "koolgee-*.whl"
$kitWheel = Find-Wheel "jupyterlab_course_kit-*.whl"
$version = ([IO.Path]::GetFileName($appWheel) -split "-")[1]
Write-Host "Building the koolGee $version installer"

$stage = Join-Path $root "build\installer"
$app = Join-Path $stage "app"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $app | Out-Null

# 1. A standalone Python: relocatable, so it still works once copied to the user's computer.
$pythons = Join-Path $stage "pythons"
uv python install $PythonVersion --install-dir $pythons --no-bin
if ($LASTEXITCODE) { throw "uv python install failed" }
$source = Get-ChildItem $pythons -Directory |
    Where-Object { $_.Name -match "^cpython-$([regex]::Escape($PythonVersion))\.\d+-windows" -and -not $_.LinkType } |
    Select-Object -First 1
if (-not $source) { throw "uv did not install Python $PythonVersion into $pythons" }
$python = Join-Path $app "python"
Copy-Item -Recurse $source.FullName $python
# uv marks its Pythons as managed by uv; this copy belongs to koolGee, so pip may install into it.
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $python "Lib\EXTERNALLY-MANAGED")
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $python "Lib\test")
$exe = Join-Path $python "python.exe"

# 2. koolGee, the Course Kit and the desktop window, from these wheels; the rest from PyPI.
# PYTHONNOUSERSITE: packages in this computer's own per-user Python folder must not count as
# installed, or pip would leave them out of the bundle.
$env:PYTHONNOUSERSITE = "1"
& $exe -m pip install --disable-pip-version-check --no-warn-script-location --no-cache-dir `
    $kitWheel "$appWheel[desktop]"
if ($LASTEXITCODE) { throw "pip install failed" }
& $exe -m compileall -q -j 0 (Join-Path $python "Lib") | Out-Null

# 3. Tell `koolgee update` and the update notice that this copy came from the installer.
@{ channel = "installer"; version = $version } | ConvertTo-Json |
    Set-Content -Encoding ascii (Join-Path $python "koolgee-install.json")
Copy-Item (Join-Path $root "distribution\koolgee\koolgee.ico") (Join-Path $app "koolgee.ico")

# 4. Pack it.
if (-not $Iscc) {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
        "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
        "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
    )
    $Iscc = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $Iscc) { $Iscc = (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source }
    if (-not $Iscc) { throw "Inno Setup 6 (ISCC.exe) not found. Install it, or pass -Iscc." }
}
New-Item -ItemType Directory -Force $Out | Out-Null
$outDir = (Resolve-Path $Out).Path
& $Iscc /Q "/DAppVersion=$version" "/DSourceDir=$app" "/DOutputDir=$outDir" `
    (Join-Path $root "distribution\installer\koolgee.iss")
if ($LASTEXITCODE) { throw "Inno Setup failed" }
Write-Host "Wrote $(Join-Path $outDir "koolGee-Setup-$version.exe")"
