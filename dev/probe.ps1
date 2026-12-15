# dev\probe.ps1 - runs several bridge calls and saves the replies to dev\out.txt (gitignored),
# so Claude can read them. Usage: & .\dev\probe.ps1 'file with one call per line: op|argsJson'
param([string]$CallsFile)
$out = Join-Path $PSScriptRoot 'out.txt'
$lines = Get-Content $CallsFile
$result = foreach ($l in $lines) {
    if (-not $l.Trim()) { continue }
    $op, $a = $l -split '\|', 2
    if (-not $a) { $a = '{}' }
    "### $op $a"
    & (Join-Path $PSScriptRoot 'call.ps1') $op $a
}
$result | Out-File $out -Encoding utf8
Write-Host "done -> $out"
