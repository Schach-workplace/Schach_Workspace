# Signs the file for Google Play with the key of the live app. The password is read from its file and never shown.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\sign-play-bundle.ps1 -In <app-release.aab> -Out <file.aab> -Key <folder of the key>
# Exit codes: 0 fine, 1 stopped. Windows PowerShell 5.1, ASCII only.
param([Parameter(Mandatory)][string]$In, [Parameter(Mandatory)][string]$Out, [Parameter(Mandatory)][string]$Key)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tools.ps1')
Initialize-MobileTools
Add-Type -AssemblyName System.IO.Compression.FileSystem
$jarsigner = Join-Path $env:JAVA_HOME 'bin\jarsigner.exe'
if (-not (Test-Path -LiteralPath $jarsigner)) { Write-Host 'STOPPED: jarsigner is missing'; exit 1 }
Copy-Item -LiteralPath $In -Destination $Out -Force
# The build signs with the test key. Google refuses a file with two signatures
$zip = [IO.Compression.ZipFile]::Open($Out, 'Update')
try { foreach ($old in @($zip.Entries | Where-Object { $_.FullName -match '^META-INF/([^/]+\.(SF|RSA|DSA|EC)|MANIFEST\.MF)$' })) { $old.Delete() } }
finally { $zip.Dispose() }
& $jarsigner -keystore "$Key\workplace-release.jks" "-storepass:file" "$Key\password.txt" -sigalg SHA256withRSA -digestalg SHA-256 $Out workplace | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $Out -Force; Write-Host 'STOPPED: the file was not signed'; exit 1 }
Write-Host "Ready: $Out"
exit 0
