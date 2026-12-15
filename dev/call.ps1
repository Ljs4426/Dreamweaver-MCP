# dev\call.ps1 <op> [argsJson] - send one call to the bridge and print the reply.
# Reads the token from config.json but never prints it. For testing the bridge by hand.
param([string]$Op, [string]$ArgsJson = '{}')
$cfg = Get-Content (Join-Path $env:APPDATA 'dreamweaver-mcp\config.json') -Raw | ConvertFrom-Json
$body = '{"token":"' + $cfg.token + '","op":"' + $Op + '","args":' + $ArgsJson + '}'
try {
    (Invoke-WebRequest -UseBasicParsing -Method Post -Uri "http://127.0.0.1:$($cfg.port)/call" `
        -Body $body -ContentType 'application/json' -TimeoutSec 40).Content
} catch {
    if ($_.Exception.Response) {
        $r = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())
        'HTTP error: ' + $r.ReadToEnd()
    } else { 'no answer: ' + $_.Exception.Message }
}
