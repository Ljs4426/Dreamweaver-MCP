<#
.SYNOPSIS
  Undoes install.ps1: removes the panel, the config/logs, the Claude registrations and
  restores the old PlayerDebugMode value. Safe to re-run. Run it from a NORMAL PowerShell window.

.PARAMETER RemoveBackups  Also delete the timestamped config backups install.ps1 made.
#>
param([switch]$RemoveBackups)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding $false
$cfgDir = Join-Path $env:APPDATA 'dreamweaver-mcp'
$stateFile = Join-Path $cfgDir 'install-state.json'
$state = if (Test-Path $stateFile) { Get-Content $stateFile -Raw | ConvertFrom-Json } else { $null }
if (-not $state) { Write-Warning "No install-state.json found; removing what can be found by name." }

function Remove-Server($file) {
    if (-not $file -or -not (Test-Path $file)) { return }
    $j = Get-Content $file -Raw | ConvertFrom-Json
    if ($j.PSObject.Properties['mcpServers'] -and $j.mcpServers.PSObject.Properties['dreamweaver']) {
        $j.mcpServers.PSObject.Properties.Remove('dreamweaver')
        [IO.File]::WriteAllText($file, ($j | ConvertTo-Json -Depth 100), $utf8)
        Write-Host "Removed 'dreamweaver' from $file"
    }
}

# Claude Code
$claude = (Get-Command claude -ErrorAction SilentlyContinue).Source
if ($claude) { & $claude mcp remove dreamweaver --scope user 2>$null | Out-Null }
Remove-Server (Join-Path $env:USERPROFILE '.claude.json')
# Claude desktop (use the recorded file; without a state file, look in the usual places)
if ($state -and $state.registered.desktop_file) { Remove-Server $state.registered.desktop_file }
elseif (-not $state) {
    $found = @(Join-Path $env:APPDATA 'Claude\claude_desktop_config.json') +
        @(Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Claude-Data') -Recurse -Depth 2 -Filter 'claude_desktop_config.json' -ErrorAction SilentlyContinue | ForEach-Object FullName) +
        @(Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Packages') -Recurse -Depth 5 -Filter 'claude_desktop_config.json' -ErrorAction SilentlyContinue | ForEach-Object FullName)
    foreach ($f in $found) { if ($f -and (Test-Path $f)) { Remove-Server $f } }
}

# Extension folder (and the CEP\extensions folder too, if install created it and it is now empty)
$extRoot = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$ext = Join-Path $extRoot 'com.claude.dwbridge'
if (Test-Path $ext) { Remove-Item -Recurse -Force $ext; Write-Host "Removed $ext" }
if ($state -and -not $state.extensions_root_existed -and (Test-Path $extRoot) -and -not (Get-ChildItem $extRoot -Force)) {
    Remove-Item $extRoot; Write-Host "Removed empty $extRoot"
}

# Registry: put PlayerDebugMode back how it was
if ($state) {
    $reg = $state.registry.path
    if (Test-Path $reg) {
        if ($null -eq $state.registry.original_player_debug_mode) {
            Remove-ItemProperty -Path $reg -Name PlayerDebugMode -ErrorAction SilentlyContinue
            Write-Host "Registry: removed PlayerDebugMode (it was not set before)"
        } else {
            Set-ItemProperty -Path $reg -Name PlayerDebugMode -Value ([string]$state.registry.original_player_debug_mode) -Type String
            Write-Host "Registry: restored PlayerDebugMode = $($state.registry.original_player_debug_mode)"
        }
        if (-not $state.registry.key_existed -and -not (Get-Item $reg).GetValueNames() -and -not (Get-ChildItem $reg)) {
            Remove-Item $reg; Write-Host "Registry: removed empty key $reg"
        }
    }
} else {
    Write-Warning "Without install-state.json the old PlayerDebugMode value is unknown, so it was left alone. To clear it yourself: reg delete HKCU\Software\Adobe\CSXS.<N> /v PlayerDebugMode /f"
}

# Config, token, logs, state. (A running Claude Code / Claude desktop keeps server.log open;
# if that blocks deletion, quit them and run this script again.)
if (Test-Path $cfgDir) {
    Remove-Item -Recurse -Force $cfgDir -ErrorAction SilentlyContinue
    if (Test-Path $cfgDir) { Write-Warning "Could not remove everything in $cfgDir (a file is in use). Quit Claude Code and the Claude desktop app, then run uninstall.ps1 again." }
    else { Write-Host "Removed $cfgDir" }
}

# Backups
$backups = @()
foreach ($f in @((Join-Path $env:USERPROFILE '.claude.json'), $(if ($state) { $state.registered.desktop_file }))) {
    if ($f) { $backups += Get-ChildItem "$f.bak-*" -ErrorAction SilentlyContinue }
}
if ($RemoveBackups) { $backups | Remove-Item -Force; Write-Host "Removed $($backups.Count) backup file(s)" }
elseif ($backups) { Write-Host "Kept config backups (delete them yourself or re-run with -RemoveBackups):"; $backups | ForEach-Object { Write-Host "  $($_.FullName)" } }

Write-Host "`nUninstalled. Restart Dreamweaver and Claude. (server\.venv inside the repo folder is left alone; delete the folder to remove it.)"
