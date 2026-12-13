# Builds the signed ZXP package of Notes Maker.
# Uses ZXPSignCmd from Adobe-CEP/CEP-Resources (downloaded on first run).
#
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\build-zxp.ps1

param(
    [string]$Version = '0.2.8',
    [string]$CertPassword = 'notesmaker-2026'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if ($Version -notmatch '^\d+\.\d+\.\d+$') {
    throw "Version must be X.Y.Z (used in file names and paths), got: $Version"
}

$root = Split-Path -Parent $PSScriptRoot
$extDir = Join-Path $root 'com.notesmaker'
$distDir = Join-Path $root 'dist'
$out = Join-Path $distDir ("NotesMaker-" + $Version + ".zxp")

if (-not (Test-Path $extDir)) { throw "Extension not found: $extDir" }
if (-not (Test-Path $distDir)) { New-Item -ItemType Directory -Force -Path $distDir | Out-Null }

# 1. ZXPSignCmd (pinned to the commit that uploaded 4.1.103 — no moving master)
$tool = Join-Path $env:TEMP 'ZXPSignCmd.exe'
if (-not (Test-Path $tool)) {
    Write-Host 'Downloading ZXPSignCmd...'
    Invoke-WebRequest 'https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/de5053ce92705e4a4ec68f519fc962dfbae70724/ZXPSignCMD/4.1.103/win64/ZXPSignCmd.exe' `
        -OutFile $tool -UseBasicParsing -TimeoutSec 180
}

# 2. Self-signed certificate (created once, cached between builds)
$cert = Join-Path $env:TEMP 'cn-signing.p12'
if (-not (Test-Path $cert)) {
    Write-Host 'Creating a self-signed certificate...'
    & $tool -selfSignedCert RU Moscow 'k0v3R' 'Notes Maker' $CertPassword $cert | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "ZXPSignCmd -selfSignedCert failed (exit $LASTEXITCODE)" }
    if (-not (Test-Path $cert)) { throw 'Failed to create the certificate' }
}

# 3. Staging copy in %TEMP%: the remote-debug file (.debug) never ships in the
#    ZXP, while LICENSE and NOTICE do (the MIT license and the third-party
#    notices travel with the package), and the signer writes mimetype/META-INF
#    into its INPUT folder — into the staging copy here, never into the repo.
$stage = Join-Path $env:TEMP ("cn-zxp-stage-" + $Version)
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Get-ChildItem -Path $extDir -Force |
    Where-Object { $_.Name -notin @('.debug', 'META-INF', 'mimetype') } |
    Copy-Item -Destination $stage -Recurse -Force
Copy-Item (Join-Path $root 'LICENSE') $stage -Force
Copy-Item (Join-Path $root 'NOTICE') $stage -Force

# 4. Signing. No -tsa: with ZXPSignCmd 4.1.103 the timestamp step fails and
#    aborts signing; a self-signed personal cert does not need one.
if (Test-Path $out) { Remove-Item $out -Force }
Write-Host 'Signing the package...'
& $tool -sign $stage $out $cert $CertPassword | Out-Null
if ($LASTEXITCODE -ne 0) { throw "ZXPSignCmd -sign failed (exit $LASTEXITCODE)" }
if (-not (Test-Path $out)) { throw 'ZXP was not created' }

# 5. Signature check (fails the build on a bad signature)
Write-Host 'Verifying the signature...'
$verify = & $tool -verify $out
if ($LASTEXITCODE -ne 0) { throw "ZXPSignCmd -verify failed (exit $LASTEXITCODE)" }
Write-Host ($verify | Select-Object -Last 1)

Remove-Item $stage -Recurse -Force
Write-Host ("Done: " + $out + " (" + [math]::Round((Get-Item $out).Length / 1MB, 2) + " MB)")
