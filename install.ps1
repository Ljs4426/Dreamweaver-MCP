<#
.SYNOPSIS
  Installs the Dreamweaver MCP bridge and registers the server with Claude. Safe to re-run.

.DESCRIPTION
  What this changes (uninstall.ps1 undoes all of it):
    1. Registry: HKCU\Software\Adobe\CSXS.<N>\PlayerDebugMode = "1"   (lets Dreamweaver load an
       unsigned panel; N is detected from your Dreamweaver). The old value is saved first.
    2. Folder:   %APPDATA%\Adobe\CEP\extensions\com.claude.dwbridge\   (the Claude Bridge panel)
    3. Folder:   %APPDATA%\dreamweaver-mcp\   config.json (secret token), logs\, install-state.json
    4. Python environment: server\.venv (created with uv; stays inside this repo folder)
    5. Claude Code:    adds a "dreamweaver" server at user scope (~\.claude.json), after a backup
    6. Claude desktop: adds a "dreamweaver" server to claude_desktop_config.json, after a backup
  Nothing else is touched. Other MCP servers in those config files are kept.

  Run it from a NORMAL PowerShell window (not from inside another tool's sandbox), because
  it writes to the real Windows registry.

.PARAMETER NewToken      Replace the secret token (default: keep the existing one on re-runs).
.PARAMETER AllowEval     Turn on the raw dw_eval tool (off by default; advanced).
.PARAMETER SkipClaudeCode / SkipDesktop   Don't register with that app.
.PARAMETER DesktopConfig Full path to claude_desktop_config.json if it isn't found automatically.
.PARAMETER CsxsVersion   Force the CEP/CSXS number (e.g. 12) instead of detecting it.
#>
param(
    [switch]$NewToken,
    [switch]$AllowEval,
    [switch]$SkipClaudeCode,
    [switch]$SkipDesktop,
    [string]$DesktopConfig,
    [int]$CsxsVersion
)
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$utf8 = New-Object Text.UTF8Encoding $false

function Write-Json($path, $obj) {
    [IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 100), $utf8)
}
function Backup($path) {
    $bak = "$path.bak-$stamp"
    Copy-Item $path $bak
    Write-Host "  backup: $bak"
}

# --- 1. find Dreamweaver and its CEP (CSXS) version --------------------------------------------
$dwDir = $null
$entry = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like 'Adobe Dreamweaver*' } | Select-Object -First 1
if ($entry) { $dwDir = $entry.InstallLocation }
if (-not $CsxsVersion) {
    $dll = if ($dwDir) { Join-Path $dwDir 'PlugPlugOwl.dll' }
    if ($dll -and (Test-Path $dll)) { $CsxsVersion = (Get-Item $dll).VersionInfo.FileMajorPart }
}
if (-not $CsxsVersion) { throw "Could not detect Dreamweaver's CEP version. Re-run with -CsxsVersion <number>." }
Write-Host "Dreamweaver: $dwDir  (CEP/CSXS $CsxsVersion)"

# --- state file: remembers what we changed so uninstall can undo it ---------------------------
$cfgDir = Join-Path $env:APPDATA 'dreamweaver-mcp'
$stateFile = Join-Path $cfgDir 'install-state.json'
New-Item -ItemType Directory -Force $cfgDir | Out-Null
$state = if (Test-Path $stateFile) { Get-Content $stateFile -Raw | ConvertFrom-Json } else { $null }

# --- 2. registry: PlayerDebugMode --------------------------------------------------------------
$regPath = "HKCU:\Software\Adobe\CSXS.$CsxsVersion"
$existing = $null; $keyExisted = Test-Path $regPath
if ($keyExisted) { $existing = (Get-ItemProperty $regPath -ErrorAction SilentlyContinue).PlayerDebugMode }
if ($state) {
    $originalDebug = $state.registry.original_player_debug_mode   # keep the very first value we saw
    $keyExisted = $state.registry.key_existed
} else {
    $originalDebug = $existing
}
if (-not $keyExisted -and -not (Test-Path $regPath)) { New-Item -Path $regPath -Force | Out-Null }
Set-ItemProperty -Path $regPath -Name PlayerDebugMode -Value '1' -Type String
Write-Host "Registry: $regPath PlayerDebugMode = 1 (was: $(if ($null -eq $originalDebug) { 'not set' } else { $originalDebug }))"

# --- 3. extension folder -----------------------------------------------------------------------
$extRoot = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$extRootExisted = if ($state) { $state.extensions_root_existed } else { Test-Path $extRoot }
$extDst = Join-Path $extRoot 'com.claude.dwbridge'
New-Item -ItemType Directory -Force $extDst | Out-Null
Copy-Item -Recurse -Force (Join-Path $repo 'extension\*') $extDst
Copy-Item -Force (Join-Path $repo 'extension\.debug') $extDst
Write-Host "Extension: $extDst"

# --- 4. config.json (token) ---------------------------------------------------------------------
$cfgFile = Join-Path $cfgDir 'config.json'
$cfg = $null
if ((Test-Path $cfgFile) -and -not $NewToken) { $cfg = Get-Content $cfgFile -Raw | ConvertFrom-Json }
if (-not $cfg -or -not $cfg.token) {
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $cfg = [ordered]@{ token = (-join ($bytes | ForEach-Object { $_.ToString('x2') })); port = 47821; allow_eval = $false }
    Write-Host "Config: created a new secret token"
}
if ($AllowEval) { $cfg.allow_eval = $true }
Write-Json $cfgFile $cfg
New-Item -ItemType Directory -Force (Join-Path $cfgDir 'logs') | Out-Null
Write-Host "Config: $cfgFile"

# --- 5. Python environment ---------------------------------------------------------------------
$uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
if (-not $uv) { $uv = Join-Path $env:USERPROFILE '.local\bin\uv.exe' }
if (-not (Test-Path $uv)) { throw "uv not found. Install it from https://docs.astral.sh/uv/ and re-run." }
Push-Location (Join-Path $repo 'server')
try { & $uv sync; if ($LASTEXITCODE -ne 0) { throw "uv sync failed" } } finally { Pop-Location }
$python = Join-Path $repo 'server\.venv\Scripts\python.exe'
if (-not (Test-Path $python)) { throw "Expected $python after uv sync." }

# --- 6. register with Claude Code (user scope) ----------------------------------------------------
$registered = [ordered]@{ claude_code = $false; claude_code_file = $null; desktop = $false; desktop_file = $null }
if (-not $SkipClaudeCode) {
    $claude = (Get-Command claude -ErrorAction SilentlyContinue).Source
    if ($claude) {
        & $claude mcp remove dreamweaver --scope user 2>$null | Out-Null
        & $claude mcp add --scope user dreamweaver -- $python -m dreamweaver_mcp
        $registered.claude_code = $true
        Write-Host "Claude Code: registered with 'claude mcp add'"
    } else {
        $file = Join-Path $env:USERPROFILE '.claude.json'
        if (Test-Path $file) {
            Backup $file
            $j = Get-Content $file -Raw | ConvertFrom-Json
        } else { $j = [pscustomobject]@{} }
        if (-not $j.PSObject.Properties['mcpServers']) { $j | Add-Member mcpServers ([pscustomobject]@{}) }
        $srv = [pscustomobject]@{ type = 'stdio'; command = $python; args = @('-m', 'dreamweaver_mcp'); env = [pscustomobject]@{} }
        if ($j.mcpServers.PSObject.Properties['dreamweaver']) { $j.mcpServers.dreamweaver = $srv } else { $j.mcpServers | Add-Member dreamweaver $srv }
        Write-Json $file $j
        $registered.claude_code = $true; $registered.claude_code_file = $file
        Write-Host "Claude Code: added to $file"
    }
}

# --- 7. register with the Claude desktop app ------------------------------------------------------
if (-not $SkipDesktop) {
    $file = $DesktopConfig
    if (-not $file) {
        $candidates = @(Join-Path $env:APPDATA 'Claude\claude_desktop_config.json') +
            @(Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Claude-Data') -Recurse -Depth 2 -Filter 'claude_desktop_config.json' -ErrorAction SilentlyContinue | ForEach-Object FullName) +
            @(Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Packages') -Recurse -Depth 5 -Filter 'claude_desktop_config.json' -ErrorAction SilentlyContinue | ForEach-Object FullName)
        $file = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    }
    if (-not $file) {
        Write-Warning "Could not find claude_desktop_config.json. Re-run with -DesktopConfig <path> (Claude > Settings > Developer > Edit Config shows it)."
    } else {
        Backup $file
        $j = Get-Content $file -Raw | ConvertFrom-Json
        if (-not $j.PSObject.Properties['mcpServers']) { $j | Add-Member mcpServers ([pscustomobject]@{}) }
        $srv = [pscustomobject]@{ command = $python; args = @('-m', 'dreamweaver_mcp') }
        if ($j.mcpServers.PSObject.Properties['dreamweaver']) { $j.mcpServers.dreamweaver = $srv } else { $j.mcpServers | Add-Member dreamweaver $srv }
        Write-Json $file $j
        $registered.desktop = $true; $registered.desktop_file = $file
        Write-Host "Claude desktop: added to $file  (restart the Claude app to load it)"
    }
}

# --- remember everything for uninstall.ps1 ------------------------------------------------------------
Write-Json $stateFile ([ordered]@{
    installed_at = (Get-Date).ToString('s')
    registry = [ordered]@{ path = $regPath; key_existed = $keyExisted; original_player_debug_mode = $originalDebug }
    extensions_root_existed = $extRootExisted
    registered = $registered
})
Write-Host "`nDone. Restart Dreamweaver, open Window > Extensions > Claude Bridge, then restart Claude."
