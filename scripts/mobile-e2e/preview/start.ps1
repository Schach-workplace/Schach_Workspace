# Shows the app in a browser on this computer: http://localhost:8097. For a first look at the pages without a phone.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\preview\start.ps1
# The browser is not the phone: calls, camera, push and the locked store do not work here, and text can be drawn
# a little differently. A page is only finished after the check on a phone. Windows PowerShell 5.1, ASCII only.
$ErrorActionPreference = 'Stop'
$env:EXPO_OVERRIDE_METRO_CONFIG = Join-Path $PSScriptRoot 'metro.config.js'
$env:EXPO_PUBLIC_SERVER_URL = 'http://127.0.0.1:18090'
$env:EXPO_NO_TELEMETRY = '1'
Set-Location (Join-Path $PSScriptRoot '..\..\..\mobile')
& npx expo start --web --port 8097 --localhost
exit $LASTEXITCODE
