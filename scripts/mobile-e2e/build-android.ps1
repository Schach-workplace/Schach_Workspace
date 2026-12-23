# Makes the Android test build in the short folder D:\wm. Nothing is sent to Expo or a store.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\build-android.ps1
#   -CopyOnly   only bring the changed files to D:\wm and make the Android project
# The app id is com.schachengineers.workspace.qa, so the real app on the phone stays as it is.
# The server address in the build is the fault switch on this computer (adb reverse), never the real server.
# Exit codes: 0 fine, 1 stopped. Windows PowerShell 5.1, ASCII only.
param([switch]$CopyOnly)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tools.ps1')
Initialize-MobileTools
$target = 'D:\wm'
$minimumFreeGB = 15

function Stop-Build([string]$Text) { Write-Host "STOPPED: $Text"; exit 1 }

$free = [math]::Round((Get-PSDrive -Name D).Free / 1GB, 1)
if ($free -lt ($minimumFreeGB + 8)) { Stop-Build "only $free GB are free on drive D. The build needs 8 GB and $minimumFreeGB GB must stay free." }

Write-Host '1/3 Copy'
foreach ($folder in 'mobile', 'shared') {
    $from = Join-Path $RepoRoot $folder
    # Only the app's own output folders are left out. Packages also have folders with these names, and they are needed.
    # .env files are never copied.
    & robocopy $from "$target\$folder" /MIR /XJ /MT:16 /R:1 /W:1 /NFL /NDL /NP /NJH /NJS /XD "$from\.expo" "$from\android" "$from\ios" "$from\dist" "$from\node_modules" "$target\$folder\.expo" "$target\$folder\android" "$target\$folder\ios" "$target\$folder\node_modules" /XF .env '.env.*' '*.tmp.*'
    if ($LASTEXITCODE -ge 8) { Stop-Build "the copy of $folder failed" }
    # Gradle writes into the packages. /MIR would delete that, and each build would start from the beginning.
    if (Test-Path "$from\node_modules") {
        & robocopy "$from\node_modules" "$target\$folder\node_modules" /E /XJ /MT:16 /R:1 /W:1 /NFL /NDL /NP /NJH /NJS /XF .env '.env.*'
    }
    if ($LASTEXITCODE -ge 8) { Stop-Build "the copy of $folder failed" }
}

Write-Host '2/3 Android project'
$env:EXPO_PUBLIC_SERVER_URL = 'http://127.0.0.1:18090'
$env:EXPO_NO_TELEMETRY = '1'
$env:CI = '1'
$env:GRADLE_USER_HOME = 'D:\SchachMobileQA\gradle-cache'
Push-Location "$target\mobile"
try {
    & node node_modules\expo\bin\cli prebuild -p android --no-install
    if ($LASTEXITCODE -ne 0) { Stop-Build 'the Android project was not made' }
    if ($CopyOnly) { Write-Host 'Only copied, as asked.'; exit 0 }

    Write-Host '3/3 Build (the first time takes long)'
    Set-Location android
    & .\gradlew.bat app:assembleDebug --init-script "$PSScriptRoot\qa-build.init.gradle" -PreactNativeArchitectures=arm64-v8a --max-workers=4 --build-cache --console=plain
    if ($LASTEXITCODE -ne 0) { Stop-Build 'the build failed, see the lines above' }
}
finally { Pop-Location }
$apk = "$target\mobile\android\app\build\outputs\apk\debug\app-debug.apk"
Write-Host "Ready: $apk"
Write-Host 'Install: adb install -r <file>, then adb reverse tcp:8081 tcp:8081 and adb reverse tcp:18090 tcp:18090'
exit 0
