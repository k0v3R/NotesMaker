# Installs the Notes Maker extension for Adobe Premiere Pro (Windows).
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Uninstall

param(
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$src = Join-Path $PSScriptRoot '..\com.notesmaker'
$manifest = Join-Path $src 'CSXS\manifest.xml'
if (-not (Test-Path $manifest)) {
    throw "Extension manifest not found: $manifest"
}

# Removal lives in uninstall.ps1 (single implementation, no drift).
if ($Uninstall) {
    & (Join-Path $PSScriptRoot 'uninstall.ps1')
    return
}

$appData = [Environment]::GetFolderPath('ApplicationData')
$cepRoot = Join-Path $appData 'Adobe\CEP\extensions'
$dst = Join-Path $cepRoot 'com.notesmaker'

# A previous copy is removed wholesale first, so files deleted from the
# repository cannot linger in the installed extension.
if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dst | Out-Null

# Copy everything except the signer's leftovers (META-INF/mimetype would
# appear in the source folder after a ZXP build); -Force picks up the
# dotfile .debug.
Get-ChildItem -Path $src -Force |
    Where-Object { $_.Name -notin @('META-INF', 'mimetype') } |
    Copy-Item -Destination $dst -Recurse -Force
Write-Host "Copied to: $dst"

# Allow loading unsigned extensions (PlayerDebugMode)
# for all current CEP versions (CSXS 9-14; PPRO 14.4/2020 = CSXS.10, current
# releases = CSXS.12+; 9 and 13-14 are harmless extra coverage).
foreach ($v in 9..14) {
    $key = "HKCU:\Software\Adobe\CSXS.$v"
    if (-not (Test-Path $key)) {
        New-Item -Path $key -Force | Out-Null
    }
    Set-ItemProperty -Path $key -Name PlayerDebugMode -Value '1' -Type String
}
Write-Host "PlayerDebugMode enabled for CSXS.9 ... CSXS.14 (HKCU)."

Write-Host ""
Write-Host "Done. Now:"
Write-Host "  1. Restart Premiere Pro (extensions load only at startup)."
Write-Host "  2. Open 'Window > Extensions > Notes Maker'."
Write-Host "  3. Click New (bottom left) for a new note, or Open to pick a text file."
Write-Host ""
Write-Host "Remote debugging (while PPRO runs): http://localhost:8099"
