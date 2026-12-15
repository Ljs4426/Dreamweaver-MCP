# dev\deploy.ps1 - developer helper (install.ps1 will do the full job later).
# 1. Creates %APPDATA%\dreamweaver-mcp\config.json with a random token, if it doesn't exist yet.
# 2. Copies the extension\ folder into the CEP extensions folder.
# Run it from a normal PowerShell terminal.
param([switch]$AllowEval)   # -AllowEval turns on the raw dw_eval op (dev/testing only)

$repo = Split-Path -Parent $PSScriptRoot
$cfgDir = Join-Path $env:APPDATA 'dreamweaver-mcp'
$cfgFile = Join-Path $cfgDir 'config.json'
New-Item -ItemType Directory -Force $cfgDir | Out-Null

if (-not (Test-Path $cfgFile)) {
    # 32 random bytes as hex = a 64-character secret token
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $cfg = [ordered]@{ token = $token; port = 47821; allow_eval = $false }
    [IO.File]::WriteAllText($cfgFile, ($cfg | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
    Write-Host "Created $cfgFile"
}
if ($AllowEval) {
    $cfg = Get-Content $cfgFile -Raw | ConvertFrom-Json
    $cfg.allow_eval = $true
    [IO.File]::WriteAllText($cfgFile, ($cfg | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
    Write-Host "allow_eval = true"
}

$dst = Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.claude.dwbridge'
New-Item -ItemType Directory -Force $dst | Out-Null
Copy-Item -Recurse -Force (Join-Path $repo 'extension\*') $dst
Copy-Item -Force (Join-Path $repo 'extension\.debug') $dst
Write-Host "Copied extension to $dst"
