# Builds the signed ZXP package of Notes Maker.
# Uses ZXPSignCmd from Adobe-CEP/CEP-Resources (downloaded on first run,
# verified against a pinned SHA-256 before it is ever executed).
#
# Usage:
#   $env:NOTESMAKER_CERT_PASSWORD = '<password>'
#   powershell -ExecutionPolicy Bypass -File scripts\build-zxp.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\build-zxp.ps1 -CertPassword '<password>'

param(
    [string]$Version = '0.2.9',
    [string]$CertPassword = ''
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
$manifestPath = Join-Path $extDir 'CSXS\manifest.xml'

if (-not (Test-Path $extDir)) { throw "Extension not found: $extDir" }
if (-not (Test-Path $manifestPath)) { throw "Extension manifest not found: $manifestPath" }
if (-not (Test-Path $distDir)) { New-Item -ItemType Directory -Force -Path $distDir | Out-Null }

# The build version must match the manifest — a ZXP named X.Y.Z must contain X.Y.Z.
[xml]$manifestXml = Get-Content -Path $manifestPath -Raw -Encoding UTF8
$bundleVersion = [string]$manifestXml.ExtensionManifest.ExtensionBundleVersion
$panelNode = @($manifestXml.ExtensionManifest.ExtensionList.Extension) |
    Where-Object { $_.Id -eq 'com.notesmaker.panel' } | Select-Object -First 1
$panelVersion = if ($panelNode) { [string]$panelNode.Version } else { '' }
if ($bundleVersion -ne $Version -or $panelVersion -ne $Version) {
    throw "Manifest version (bundle $bundleVersion, panel $panelVersion) does not match -Version $Version."
}

if (-not $CertPassword) { $CertPassword = $env:NOTESMAKER_CERT_PASSWORD }
if (-not $CertPassword) {
    throw 'Set a certificate password with -CertPassword or the NOTESMAKER_CERT_PASSWORD environment variable.'
}

# 1. ZXPSignCmd (pinned to the commit that uploaded 4.1.103 — no moving master,
#    and the binary itself must match the expected SHA-256 before it is run)
$tool = Join-Path $env:TEMP 'ZXPSignCmd.exe'
$toolUrl = 'https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/de5053ce92705e4a4ec68f519fc962dfbae70724/ZXPSignCMD/4.1.103/win64/ZXPSignCmd.exe'
$toolSha256 = 'DC2E711A46504830062AC1AFEDE1F8EE08C1E21399B6C30D7D38CF907C35BCF5'
function Test-ToolHash([string]$Path) {
    if (-not (Test-Path $Path)) { return $false }
    return ((Get-FileHash -Path $Path -Algorithm SHA256).Hash -ieq $toolSha256)
}
if (-not (Test-ToolHash $tool)) {
    Write-Host 'Downloading ZXPSignCmd...'
    $download = Join-Path $env:TEMP ('ZXPSignCmd-download-' + [guid]::NewGuid().ToString('N') + '.exe')
    try {
        Invoke-WebRequest $toolUrl -OutFile $download -UseBasicParsing -TimeoutSec 180
        if (-not (Test-ToolHash $download)) {
            throw 'Downloaded ZXPSignCmd does not match the pinned SHA-256 — refusing to run it.'
        }
        Move-Item -Force -Path $download -Destination $tool
    } finally {
        if (Test-Path $download) { Remove-Item $download -Force -ErrorAction SilentlyContinue }
    }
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
try {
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
} finally {
    if (Test-Path $stage) { Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host ("Done: " + $out + " (" + [math]::Round((Get-Item $out).Length / 1MB, 2) + " MB)")
