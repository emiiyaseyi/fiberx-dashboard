# Starts FiberX hidden when you sign in to Windows, and adds a desktop shortcut.
# Undo with:  powershell -ExecutionPolicy Bypass -File autostart.ps1 -Remove
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'FiberX.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'FiberX Dashboard.url'
if ($Remove) {
  Remove-Item $startup, $desktop -ErrorAction SilentlyContinue
  'Automatic start removed.'
  return
}
$node = (Get-Command node).Source
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($startup)
$shortcut.TargetPath = "$env:SystemRoot\System32\conhost.exe"
$shortcut.Arguments = "--headless `"$node`" `"$PSScriptRoot\server.js`""
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Save()
"[InternetShortcut]`nURL=http://localhost:8787" | Set-Content -Encoding ascii $desktop
"Added: $startup"
"Added: $desktop"
