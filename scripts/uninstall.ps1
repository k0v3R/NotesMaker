# Uninstalls the Notes Maker extension (Windows).
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\uninstall.ps1

$ErrorActionPreference = 'Stop'

$appData = [Environment]::GetFolderPath('ApplicationData')
$cepRoot = Join-Path $appData 'Adobe\CEP\extensions'
$dst = Join-Path $cepRoot 'com.notesmaker'

if (Test-Path $dst) {
    Remove-Item $dst -Recurse -Force
    Write-Host "Extension removed: $dst"
} else {
    Write-Host "Extension not installed: $dst"
}

Write-Host ""
Write-Host "Left to do:"
Write-Host "  - restart Premiere Pro so the extension unloads from memory;"
Write-Host "  - PlayerDebugMode in HKCU\Software\Adobe\CSXS.9..14 was NOT disabled -"
Write-Host "    it is shared by all unsigned extensions and may be needed by others;"
Write-Host "  - panel state (recents, appearance) lives in the CEP extension storage and is kept;"
Write-Host "  - your text files themselves are never touched by install/uninstall."
