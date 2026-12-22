<#
.SYNOPSIS
Checks that an installed koolGee starts and serves everything it should.

.DESCRIPTION
Starts koolGee from the given Python on a throwaway folder, then checks: the version, the
desktop window's module, the koolGee branding and Course Kit in the app page, the update
check endpoint and its install channel. Stops the server afterwards.
    powershell -File scripts/smoke-test-install.ps1 -Python "$env:LOCALAPPDATA\Programs\koolGee\python\python.exe" -Channel installer

.PARAMETER Python
The python.exe koolGee is installed in.
.PARAMETER Version
The version expected. Default: whatever koolgee reports, unchecked.
.PARAMETER Channel
The install channel `/koolgee/update` should report (installer, pip, uv-tool, uv-project).
#>
param(
    [Parameter(Mandatory = $true)][string]$Python,
    [string]$Version = "",
    [string]$Channel = ""
)
$ErrorActionPreference = "Stop"
$failures = @()
function Check([bool]$Ok, [string]$What) {
    if ($Ok) { Write-Host "  ok    $What" } else { Write-Host "  FAIL  $What"; $script:failures += $What }
}

# The installer's copy runs with the user's own Python folder switched off (the Start-menu
# shortcut's -s), so check it the same way.
if ($Channel -eq "installer") { $env:PYTHONNOUSERSITE = "1" }
$reported = (& $Python -m koolgee --version).Trim()
Check ($LASTEXITCODE -eq 0) "koolgee --version runs ($reported)"
if ($Version) { Check ($reported -eq $Version) "version is $Version" }
& $Python -c "import webview, koolgee.desktop"
Check ($LASTEXITCODE -eq 0) "the desktop window (pywebview) imports"
# Every package must come from this install, not from the user's own Python folder.
$code = "import sys, os, jupyter_client, jupyterlab, traitlets, koolgee, webview; " +
    "bad = [m.__name__ for m in (jupyter_client, jupyterlab, traitlets, koolgee, webview) " +
    "if not os.path.abspath(m.__file__).startswith(os.path.abspath(sys.prefix))]; " +
    "print('outside the install:', bad) if bad else None; sys.exit(1 if bad else 0)"
& $Python -c $code
Check ($LASTEXITCODE -eq 0) "all packages are this install's own"

$folder = Join-Path ([IO.Path]::GetTempPath()) ("koolgee-smoke-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory $folder | Out-Null
$port = Get-Random -Minimum 20000 -Maximum 40000
$token = [guid]::NewGuid().ToString("N")
$base = "http://127.0.0.1:$port"
$headers = @{ Authorization = "token $token" }
$log = Join-Path $folder "..\koolgee-smoke-$port.log"
# The settings and workspace folders are throwaway too, so this never touches real ones.
$env:JUPYTERLAB_SETTINGS_DIR = Join-Path $folder ".settings"
$env:JUPYTERLAB_WORKSPACES_DIR = Join-Path $folder ".workspaces"
$server = Start-Process -FilePath $Python -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput $log -RedirectStandardError "$log.err" -ArgumentList @(
        "-m", "koolgee", "`"$folder`"", "--no-browser", "--ServerApp.ip=127.0.0.1",
        "--ServerApp.port=$port", "--ServerApp.port_retries=0", "--IdentityProvider.token=$token"
    )
try {
    $ready = $false
    for ($i = 0; $i -lt 120 -and -not $ready; $i++) {
        try { Invoke-RestMethod "$base/api/status" -Headers $headers | Out-Null; $ready = $true }
        catch { Start-Sleep -Milliseconds 500 }
    }
    Check $ready "the server starts"
    if ($ready) {
        $lab = (Invoke-WebRequest "$base/lab?token=$token" -UseBasicParsing).Content
        Check ($lab -match "koolGee") "the app page carries the koolGee branding"
        Check ($lab -match "jupyterlab-course-kit") "the Course Kit extension is loaded"
        $update = Invoke-RestMethod "$base/koolgee/update" -Headers $headers
        Check ($update.current -eq $reported) "the update check answers (latest on PyPI: $($update.latest))"
        if ($Channel) { Check ($update.channel -eq $Channel) "the install channel is $Channel (got $($update.channel))" }
        $theme = Invoke-RestMethod "$base/lab/api/settings/@jupyterlab/apputils-extension:themes" -Headers $headers
        # overrides.json shows up as the settings schema's default value.
        $default = $theme.schema.properties.theme.default
        Check ($default -eq "Course Kit Light") "koolGee's default settings are applied (theme: $default)"
    }
}
finally {
    try { Invoke-RestMethod "$base/api/shutdown" -Method Post -Headers $headers | Out-Null } catch {}
    if (-not $server.WaitForExit(15000)) { Stop-Process -Id $server.Id -Force }
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $folder
}
if ($failures) {
    Write-Host "Server log:"; Get-Content $log, "$log.err" -ErrorAction SilentlyContinue | Select-Object -Last 40
    throw "$($failures.Count) check(s) failed"
}
Write-Host "koolGee $reported works."
