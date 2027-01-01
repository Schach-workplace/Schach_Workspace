# Makes the Android test build in the short folder D:\wm. Nothing is sent to Expo or a store.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\build-android.ps1
#   -CopyOnly   only bring the changed files to D:\wm and make the Android project
#   -FromCommit takes the last commit and not the open files (helpers may be in the middle of a change)
#   -Standalone the app has its code inside and no page of the Expo launcher: it starts at once, without Metro.
#               The best build for flows, above all over Wi-Fi. After each code change it must be built again.
#   -Release    built like the app for the store: release code, no developer tools. Its code is inside too.
#               The last tests before a launch use this one. Only it and nothing else may talk to 127.0.0.1 on http.
#   -Emulator   for the Android emulator of a computer (x86_64). Phones cannot install it. The build for phones also
#               starts on the emulator, but it is translated there, and that is slow.
# The app id is com.schachengineers.workspace.qa, so the real app on the phone stays as it is.
# The server address in the build is the fault switch on this computer (adb reverse), never the real server.
# Exit codes: 0 fine, 1 stopped. Windows PowerShell 5.1, ASCII only.
param([switch]$CopyOnly, [switch]$FromCommit, [switch]$Standalone, [switch]$Release, [switch]$Emulator, [string]$Staging, [int]$Live, [switch]$Bundle)
# -Staging https://address: the app for the phones of the team, for the test server at that address. Own app id
# (com.schachengineers.workspace.staging), HTTPS only. mobile\src\stagingOrigin.js refuses the real server.
# -Live 5: the app for the live server with the real app id and this version code, which must be higher than the one that
# people have. The file is NOT ready to share: sign it with the key of the live app first (docs/deploy/PRODUCTION_RELEASE.md).
# -Live 6 -Bundle: the same as a file for Google Play (.aab), for 64-bit and 32-bit phones. Google makes a small app for
#               each phone from it. Sign it with sign-play-bundle.ps1, never with the test key.
if ($Bundle -and -not $Live) { Write-Host 'STOPPED: -Bundle needs -Live <version code>'; exit 1 }
if ($Staging -and $Live) { Write-Host 'STOPPED: choose -Staging or -Live'; exit 1 }
if ($Staging -or $Live) { $Release = $true }
if ($Release) { $Standalone = $true }
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tools.ps1')
Initialize-MobileTools
$target = 'D:\wm'
$minimumFreeGB = 15

function Stop-Build([string]$Text) { Write-Host "STOPPED: $Text"; exit 1 }

$free = [math]::Round((Get-PSDrive -Name D).Free / 1GB, 1)
if ($free -lt ($minimumFreeGB + 8)) { Stop-Build "only $free GB are free on drive D. The build needs 8 GB and $minimumFreeGB GB must stay free." }

Write-Host '1/3 Copy'
$source = $RepoRoot
if ($FromCommit) {
    $source = Join-Path $script:DataDir 'commit'
    if (Test-Path -LiteralPath $source) { Remove-Item -LiteralPath $source -Recurse -Force }
    $null = New-Item -ItemType Directory -Force -Path $source
    & git -C $RepoRoot archive --format=tar "--output=$source\code.tar" HEAD mobile shared
    if ($LASTEXITCODE -ne 0) { Stop-Build 'git could not give the last commit' }
    & "$env:SystemRoot\System32\tar.exe" -xf "$source\code.tar" -C $source
    if ($LASTEXITCODE -ne 0) { Stop-Build 'the last commit could not be unpacked' }
}
foreach ($folder in 'mobile', 'shared') {
    $from = Join-Path $source $folder
    $packages = Join-Path $RepoRoot "$folder\node_modules"
    # Only the app's own output folders are left out. Packages also have folders with these names, and they are needed.
    # .env files are never copied.
    & robocopy $from "$target\$folder" /MIR /XJ /MT:16 /R:1 /W:1 /NFL /NDL /NP /NJH /NJS /XD "$from\.expo" "$from\android" "$from\ios" "$from\dist" "$from\node_modules" "$target\$folder\.expo" "$target\$folder\android" "$target\$folder\ios" "$target\$folder\node_modules" /XF .env '.env.*' '*.tmp.*'
    if ($LASTEXITCODE -ge 8) { Stop-Build "the copy of $folder failed" }
    # Gradle writes into the packages. /MIR would delete that, and each build would start from the beginning.
    if (Test-Path $packages) {
        & robocopy $packages "$target\$folder\node_modules" /E /XJ /MT:16 /R:1 /W:1 /NFL /NDL /NP /NJH /NJS /XF .env '.env.*'
    }
    if ($LASTEXITCODE -ge 8) { Stop-Build "the copy of $folder failed" }
}

Write-Host '2/3 Android project'
if ($Staging) {
    $env:EXPO_PUBLIC_STAGING_BUILD = '1'
    $env:EXPO_PUBLIC_STAGING_SERVER_URL = $Staging
    $env:EXPO_PUBLIC_SERVER_URL = $null
    $env:EXPO_PUBLIC_QA_BUILD = $null
    # Its own cache of made code, because the address is inside that code. The common cache stays untouched.
    $own = 'D:\SchachMobileQA\staging-temp'
    $null = New-Item -ItemType Directory -Force -Path $own
    $env:TEMP = $own
    $env:TMP = $own
}
elseif ($Live) {
    if (-not $env:GOOGLE_SERVICES_JSON) { Stop-Build 'GOOGLE_SERVICES_JSON is missing, so no phone would get a notification' }
    $env:EXPO_PUBLIC_STAGING_BUILD = $null
    $env:EXPO_PUBLIC_STAGING_SERVER_URL = $null
    $env:EXPO_PUBLIC_QA_BUILD = $null
    $env:EXPO_PUBLIC_SERVER_URL = 'https://work.schachengineers.com'
    $env:EAS_BUILD_PROFILE = 'production'
    $env:WORKPLACE_VERSION_CODE = "$Live"
    $own = 'D:\SchachMobileQA\live-temp'
    $null = New-Item -ItemType Directory -Force -Path $own
    $env:TEMP = $own
    $env:TMP = $own
}
else {
    $env:EXPO_PUBLIC_STAGING_BUILD = $null
    $env:EXPO_PUBLIC_STAGING_SERVER_URL = $null
    $env:EXPO_PUBLIC_SERVER_URL = 'http://127.0.0.1:18090'
    $env:EXPO_PUBLIC_QA_BUILD = '1'
}
$env:EXPO_NO_TELEMETRY = '1'
$env:CI = '1'
$env:GRADLE_USER_HOME = 'D:\SchachMobileQA\gradle-cache'
Push-Location "$target\mobile"
try {
    # The code inside the app. A build with Metro must not have it: an old copy would hide a missing Metro.
    $inside = "$target\mobile\android\app\src\debug\assets"
    if (Test-Path -LiteralPath "$inside\index.android.bundle") { Remove-Item -LiteralPath "$inside\index.android.bundle" -Force }
    if ($Standalone) {
        & node "$PSScriptRoot\lib\no-launcher.cjs" "$target\mobile\package.json"
        if ($LASTEXITCODE -ne 0) { Stop-Build 'the launcher could not be left out' }
    }
    & node node_modules\expo\bin\cli prebuild -p android --no-install
    if ($LASTEXITCODE -ne 0) { Stop-Build 'the Android project was not made' }
    if ($CopyOnly) { Write-Host 'Only copied, as asked.'; exit 0 }

    $kind = 'Debug'
    $processor = $(if ($Emulator) { 'x86_64' } elseif ($Bundle) { 'arm64-v8a,armeabi-v7a' } else { 'arm64-v8a' })
    if ($Release) {
        $kind = 'Release'
        $manifest = "$target\mobile\android\app\src\release"
        # The address is inside the code of the app: never take code that was made for the other server
        foreach ($old in "$target\mobile\android\app\build\generated\assets", "$target\mobile\android\app\build\intermediates\assets") {
            if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
        }
        $null = New-Item -ItemType Directory -Force -Path $manifest
        if ($Staging -or $Live) { Remove-Item -LiteralPath "$manifest\AndroidManifest.xml" -Force -ErrorAction SilentlyContinue }
        else { Set-Content -LiteralPath "$manifest\AndroidManifest.xml" -Encoding ASCII -Value '<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools"><application android:usesCleartextTraffic="true" tools:replace="android:usesCleartextTraffic" /></manifest>' }
    }
    elseif ($Standalone) {
        $null = New-Item -ItemType Directory -Force -Path $inside
        # A development bundle: only that one accepts the test server on http.
        & node node_modules\expo\bin\cli export:embed --platform android --dev true --minify false --bytecode --entry-file index.ts --bundle-output "$inside\index.android.bundle" --assets-dest "$target\mobile\android\app\src\debug\res"
        if ($LASTEXITCODE -ne 0) { Stop-Build 'the code of the app could not be made' }
    }

    Write-Host '3/3 Build (the first time takes long)'
    Set-Location android
    # People send this file to each other: with packed libraries it is about 25 MB smaller
    $packed = $(if (($Staging -or $Live) -and -not $Bundle) { 'true' } else { 'false' })
    $what = $(if ($Bundle) { 'bundle' } else { 'assemble' })
    & .\gradlew.bat "app:$what$kind" "-Pexpo.useLegacyPackaging=$packed" -x lintVitalRelease --init-script "$PSScriptRoot\qa-build.init.gradle" "-PreactNativeArchitectures=$processor" --max-workers=4 --build-cache --console=plain
    if ($LASTEXITCODE -ne 0) { Stop-Build 'the build failed, see the lines above' }
}
finally { Pop-Location }
if ($Bundle) { Write-Host "Ready: $target\mobile\android\app\build\outputs\bundle\release\app-release.aab"; exit 0 }
$name = $(if ($Release) { 'release' } else { 'debug' })
$apk = "$target\mobile\android\app\build\outputs\apk\$name\app-$name.apk"
Write-Host "Ready: $apk"
Write-Host 'Install: adb install -r <file>, then adb reverse tcp:8081 tcp:8081 and adb reverse tcp:18090 tcp:18090'
exit 0
