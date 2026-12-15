# dev\make-test-site-ste.ps1 - creates a Dreamweaver site definition (.ste) for the test-site\ folder
# in THIS copy of the repo, then you import it in Dreamweaver: Site > Manage Sites > Import.
# (The .ste needs the full path of test-site\, so it can't be committed.)
$repo = Split-Path -Parent $PSScriptRoot
$root = (Resolve-Path (Join-Path $repo 'test-site')).Path.TrimEnd('\') + '\'
$ste = @"
<?xml version="1.0" encoding="utf-8" ?>
<site>
<localinfo sitename="Claude Test Site" localroot="$root" imagefolder="$root" spacerfilepathlocal="" refreshlocal="TRUE" cache="TRUE" curserver="" />
<remoteinfo accesstype="none" />
</site>
"@
$out = Join-Path $PSScriptRoot 'test-site.ste'
[IO.File]::WriteAllText($out, $ste, (New-Object Text.UTF8Encoding $false))
Write-Host "Created $out"
Write-Host "In Dreamweaver: Site > Manage Sites > Import, and choose that file."
