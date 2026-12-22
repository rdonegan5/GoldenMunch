# Puts a "GoldenMunch" shortcut (with the GoldenMunch icon) on your desktop and in the Start menu.
# It runs "Start GoldenMunch.bat" with its console window minimised, so it feels like an app.
# Usage: npm run shortcut   (or right-click this file -> Run with PowerShell)
$root = Split-Path -Parent $PSScriptRoot
$bat = Join-Path $root 'Start GoldenMunch.bat'
$icon = Join-Path $root 'icons\goldenmunch.ico'
$shell = New-Object -ComObject WScript.Shell
$places = @(
  [Environment]::GetFolderPath('Desktop'),
  (Join-Path ([Environment]::GetFolderPath('Programs')) '')
)
foreach ($dir in $places) {
  $path = Join-Path $dir 'GoldenMunch.lnk'
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = $bat
  $lnk.WorkingDirectory = $root
  $lnk.IconLocation = "$icon,0"
  $lnk.WindowStyle = 7  # minimised
  $lnk.Description = "Most food for your money"
  $lnk.Save()
  Write-Host "Made $path"
}
