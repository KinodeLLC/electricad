param([string]$AppPath)

# Desktop + Start Menu shortcuts for the local ElectriCAD app.
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $AppPath) {
  $AppPath = Join-Path $repo 'dist-device-hotplug\win-unpacked\ElectriCAD.exe'
}
if (-not (Test-Path -LiteralPath $AppPath)) {
  throw "ElectriCAD executable not found: $AppPath"
}
$AppPath = (Resolve-Path -LiteralPath $AppPath).Path
$ws = New-Object -ComObject WScript.Shell
$targets = @(
  (Join-Path $ws.SpecialFolders("Desktop") "ElectriCAD.lnk"),
  (Join-Path $ws.SpecialFolders("StartMenu") "ElectriCAD.lnk")
)
foreach ($lnkPath in $targets) {
  $lnk = $ws.CreateShortcut($lnkPath)
  $lnk.TargetPath = $AppPath
  $lnk.Arguments = ''
  $lnk.WorkingDirectory = Split-Path -Parent $AppPath
  $lnk.WindowStyle = 1
  $lnk.IconLocation = (Join-Path $repo 'assets\electricad.ico') + ',0'
  $lnk.Description = "ElectriCAD - the hardware IDE that can see your pins"
  $lnk.Save()
  Write-Host ("created: " + $lnkPath)
}
