param(
  [Parameter(Mandatory)][string]$Setup,
  [Parameter(Mandatory)][string]$Version,
  [string]$PreviousSetup
)

$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Run installer smoke tests only on disposable GitHub-hosted runners.'
}

function Install-ElectriCAD([string]$File) {
  # Deliberately omit /D: this must exercise the usual per-user install path.
  $process = Start-Process -FilePath (Resolve-Path -LiteralPath $File).Path -ArgumentList '/S' -PassThru -Wait
  if ($process.ExitCode -ne 0) { throw "Installer failed ($($process.ExitCode)): $File" }
}

$install = Join-Path $env:LOCALAPPDATA 'Programs\ElectriCAD'
$app = Join-Path $install 'ElectriCAD.exe'
if (Test-Path -LiteralPath $install) { throw 'Expected a clean Windows runner' }

if ($PreviousSetup) {
  Install-ElectriCAD $PreviousSetup
  if ((Get-Item -LiteralPath $app).VersionInfo.ProductVersion -notin @('0.9.9', '0.9.9.0')) {
    throw 'The baseline installer did not install ElectriCAD 0.9.9'
  }
  $profile = Join-Path $env:APPDATA 'ElectriCAD'
  $project = Join-Path $env:RUNNER_TEMP 'electricad-smoke-project'
  New-Item -ItemType Directory -Path $profile, $project -Force | Out-Null
  $settings = Join-Path $profile 'electricad-settings.json'
  $sketch = Join-Path $project 'smoke.ino'
  @{ projectsDir = $project; openLast = $false; editorFontSize = 18 } |
    ConvertTo-Json | Set-Content -LiteralPath $settings -Encoding utf8
  'void setup() {} void loop() {}' | Set-Content -LiteralPath $sketch -Encoding ascii
  $settingsHash = (Get-FileHash -LiteralPath $settings).Hash
  $sketchHash = (Get-FileHash -LiteralPath $sketch).Hash
}

Install-ElectriCAD $Setup
if ((Get-Item -LiteralPath $app).VersionInfo.ProductVersion -notin @($Version, "$Version.0")) {
  throw "Installed application is not ElectriCAD $Version"
}
$packaged = Join-Path $install 'resources\app\renderer\app.js'
if ((Get-FileHash -LiteralPath $packaged).Hash -ne (Get-FileHash -LiteralPath 'renderer/app.js').Hash) {
  throw 'Packaged renderer differs from tested source'
}
if ($PreviousSetup) {
  if ((Get-FileHash -LiteralPath $settings).Hash -ne $settingsHash -or
      (Get-FileHash -LiteralPath $sketch).Hash -ne $sketchHash) {
    throw 'Upgrade changed the existing settings or project before startup'
  }
}

$wsh = New-Object -ComObject WScript.Shell
foreach ($location in 'DesktopDirectory', 'Programs') {
  $link = Join-Path ([Environment]::GetFolderPath($location)) 'ElectriCAD.lnk'
  if (!(Test-Path -LiteralPath $link) -or $wsh.CreateShortcut($link).TargetPath -ne $app) {
    throw "Missing or incorrect ElectriCAD shortcut: $link"
  }
}

$run = Start-Process -FilePath $app -PassThru
try {
  $ready = $false
  for ($i = 0; $i -lt 45; $i++) {
    $run.Refresh()
    if ($run.HasExited) { throw "ElectriCAD exited during startup: $($run.ExitCode)" }
    if ($run.MainWindowHandle -ne 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (!$ready) { throw 'ElectriCAD did not open its window' }
} finally {
  if (!$run.HasExited) { Stop-Process -Id $run.Id }
}
