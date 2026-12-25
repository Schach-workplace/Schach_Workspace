# Runs one Maestro flow on the connected Android phone.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\run.ps1 mobile\.maestro\base\start.yaml -TaskId M0-T04
# All environment variables QA_* go to the flow (e-mails, password). They are never printed here.
# Exit codes: 0 passed, 1 failed, 2 refused, 3 not run, 4 the phone does not have its old screen values back.
param(
    [Parameter(Position = 0)][string]$Flow,
    [ValidateSet(390, 360)][int]$Width = 390,
    [ValidateSet(1.0, 2.0)][double]$Font = 1.0,
    [string]$TaskId = '',
    [string]$ServerUrl = 'http://127.0.0.1:18090',
    [string]$AppId = '',
    [int]$MetroPort = 8081,
    [int]$WaitMinutes = 60,
    [int]$TimeoutMinutes = 20,
    [switch]$KeepDriver   # the two helper apps of Maestro are on the phone already: saves about 90 seconds over Wi-Fi
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tools.ps1')
$screenScript = Join-Path $PSScriptRoot 'screen.ps1'

function Stop-Refused([string]$Reason) {
    Write-Host "REFUSED: $Reason"
    exit 2
}
function New-NotRun([string]$Reason) { return New-Object System.OperationCanceledException $Reason }

# ---- Checks that need no phone ----
if (-not $Flow) { Stop-Refused 'give a flow file, for example mobile\.maestro\base\start.yaml' }
if (-not (Test-Path -LiteralPath $Flow -PathType Leaf) -or $Flow -notmatch '[.]ya?ml$') { Stop-Refused "there is no flow file at $Flow" }
$flowPath = (Resolve-Path -LiteralPath $Flow).ProviderPath
$firstApp = Get-Content -LiteralPath $flowPath | Where-Object { $_ -match '^appId:' } | Select-Object -First 1
if ("$firstApp" -notmatch '^appId:\s*["'']?\$\{QA_APP_ID\}["'']?\s*$') { Stop-Refused 'the flow must start with "appId: ${QA_APP_ID}", so that it opens only our app' }
if ($TaskId -and $TaskId -notmatch '^M\d+-T\d+([.]\d+)?$') { Stop-Refused 'TaskId looks like M2-T02' }
if (-not (Test-LocalServerUrl $ServerUrl)) { Stop-Refused "the server $ServerUrl is not on this computer. Tests only use http://127.0.0.1:18090" }
$server = [Uri]$ServerUrl
$serverHost = "$($server.Host):$($server.Port)"
if ($env:QA_SERVER_HOST -and $env:QA_SERVER_HOST -ne $serverHost) { Stop-Refused "QA_SERVER_HOST is $env:QA_SERVER_HOST and not $serverHost" }
if (-not $AppId) { $AppId = if ($env:QA_APP_ID) { $env:QA_APP_ID } else { 'com.schachengineers.workspace.qa' } }
if (@('com.schachengineers.workspace.qa', 'com.schachengineers.workspace.staging') -notcontains $AppId) { Stop-Refused "$AppId is not a test app. The flows clear the app data, so the real Workspace app is never used" }

$code = 1
$lock = $null
$process = $null
$serial = ''
$screenTouched = $false
$ownRelease = $false
if ($script:TestDir) { Write-Host 'TEST MODE: no real phone and no real Maestro. This is not a test result.' }
try {
    $missing = @(Test-MobileTools)
    if ($missing.Count -gt 0) { throw (New-NotRun ($missing -join ', ')) }

    $flowName = [System.IO.Path]::GetFileNameWithoutExtension($flowPath)
    $lock = Enter-RunLock -Label ("$TaskId $flowName".Trim()) -WaitSeconds ($WaitMinutes * 60)
    if (-not $lock) { throw (New-NotRun "another run still uses the phone after $WaitMinutes minutes") }

    $phone = Get-MobilePhone
    if ($phone.Status -ne 'ready') { throw (New-NotRun $phone.Message) }
    $serial = $phone.Serial

    if (-not (Test-LocalPort $server.Port)) { throw (New-NotRun "the test server does not answer at $serverHost") }

    $installed = Invoke-Adb -Serial $serial -Arguments @('shell', 'pm', 'path', $AppId)
    if (-not ($installed.Lines -match '^package:')) { throw (New-NotRun "$AppId is not on the phone. This script never installs apps") }
    if ($AppId -notlike '*.staging') {
        # The store app has the same name. Flows clear the data of the app, so only a debug build is allowed, or the
        # release build of build-android.ps1: its id ends with .qa and its version with -qa, the store app has neither.
        $flags = Invoke-Adb -Serial $serial -Arguments @('shell', "dumpsys package $AppId | grep -E 'lags=\[|versionName='")
        $ownRelease = (-not ($flags.Lines -match '\bDEBUGGABLE\b')) -and $AppId.EndsWith('.workspace.qa') -and ($flags.Lines -match '^\s*versionName=\S+-qa$')
        if (-not ($flags.Lines -match '\bDEBUGGABLE\b') -and -not $ownRelease) { throw (New-NotRun "$AppId on the phone is not a development build. It could be the real app of the owner, so it is not touched") }
        if (-not (Test-LocalPort $MetroPort)) { Write-Host "Note: Metro does not answer on port $MetroPort. A development build needs it." }
    }

    foreach ($port in @($server.Port, $MetroPort)) {
        # The app always asks port 18090 of the phone. A second phone has a fault switch of its own behind it
        # (proxy.mjs with MOBILE_SWITCH_PORT), so that a rule for one phone never stops the other one.
        $target = $port
        if ($port -eq $server.Port) { $port = 18090 }
        $reverse = Invoke-Adb -Serial $serial -Arguments @('reverse', "tcp:$port", "tcp:$target")
        if ($reverse.Code -ne 0) { throw (New-NotRun "the phone cannot reach port $port of this computer (adb reverse failed)") }
    }

    $screenTouched = $true
    & $screenScript -Set -Width $Width -Font $Font -FromRunner
    if ($LASTEXITCODE -ne 0) { throw (New-NotRun 'the width or text size could not be set') }

    # ---- Maestro ----
    $parts = @((Get-Date -Format 'yyyyMMdd-HHmmss'), $TaskId, $flowName, "$Width", $(if ($Font -gt 1) { 'large' })) | Where-Object { $_ }
    $runDir = Join-Path $script:DataDir ('runs\' + ($parts -join '-'))
    $null = New-Item -ItemType Directory -Force -Path $runDir

    $values = @{}
    Get-ChildItem Env: | Where-Object { $_.Name -like 'QA_*' } | ForEach-Object { $values[$_.Name] = $_.Value }
    $values['QA_APP_ID'] = $AppId
    $values['QA_SERVER_HOST'] = $serverHost
    $values['QA_RELEASE'] = $(if ($ownRelease) { 'yes' } else { 'no' })
    $metro = [Uri]::EscapeDataString("http://127.0.0.1:$MetroPort")
    $values['QA_DEV_URL'] = "exp+workspace://expo-development-client/?url=$metro&disableOnboarding=1"

    $arguments = @()
    if ($script:TestDir) {
        $program = 'node'
        $arguments += (Join-Path $script:TestDir 'maestro.mjs')
    }
    else {
        # Java directly and not maestro.bat: cmd.exe would change signs like % and & in the values.
        $program = $script:JavaPath
        $arguments += '--enable-native-access=ALL-UNNAMED', '-classpath', "$($script:MaestroHome)\lib\*", 'maestro.cli.AppKt'
    }
    if ($script:Lane) { $arguments += '--driver-host-port', "$(7001 + 10 * [int]$env:MOBILE_LANE)" }
    $arguments += '--platform', 'android', '--device', $serial, 'test', '--no-ansi'
    if ($KeepDriver) { $arguments += '--no-reinstall-driver' }
    $arguments += "--test-output-dir=$runDir", "--debug-output=$runDir"
    foreach ($name in ($values.Keys | Sort-Object)) { $arguments += '-e', "$name=$($values[$name])" }
    $arguments += $flowPath
    $line = ($arguments | ForEach-Object { ConvertTo-ProcessArgument $_ }) -join ' '

    $outFile = Join-Path $runDir 'maestro-output.txt'
    $errFile = Join-Path $runDir 'maestro-errors.txt'
    Write-Host "Running $flowName. Maestro puts its own two helper apps on the phone if they are missing."
    $process = Start-Process -FilePath $program -ArgumentList $line -WorkingDirectory $runDir -NoNewWindow -PassThru `
        -RedirectStandardOutput $outFile -RedirectStandardError $errFile
    $null = $process.Handle   # without this, Windows PowerShell loses the exit code
    Write-RunLock $lock $process.Id
    if ($process.WaitForExit($TimeoutMinutes * 60000)) {
        $process.WaitForExit()
        $code = if ($process.ExitCode -eq 0) { 0 } else { 1 }
    }
    else {
        Write-Host "Maestro was stopped after $TimeoutMinutes minutes."
        $code = 1
    }
    foreach ($file in @($outFile, $errFile)) {
        Get-Content -LiteralPath $file -Tail 40 | ForEach-Object {
            $text = $_
            foreach ($name in $values.Keys) {
                if ($name -match 'PASSWORD|CODE|TOKEN|SECRET' -and $values[$name]) { $text = $text.Replace($values[$name], '***') }
            }
            Write-Host $text
        }
    }
    Write-Host "Logs and screenshots: $runDir"
}
catch [System.OperationCanceledException] {
    Write-Host "NOT RUN: $($_.Exception.Message)"
    $code = 3
}
catch {
    Write-Host "ERROR: $($_.Exception.Message)"
    $code = 1
}
finally {
    # Stops only the Maestro that this script started.
    if ($process -and -not $process.HasExited) {
        try { $process.Kill(); $null = $process.WaitForExit(10000) } catch { Write-Host "Maestro (PID $($process.Id)) could not be stopped." }
    }
    if ($screenTouched) {
        try { & $screenScript -Restore -FromRunner; $restored = $LASTEXITCODE -eq 0 } catch { $restored = $false }
        if (-not $restored) {
            Write-Host 'ATTENTION: the phone still has the test width or text size. Connect it and run: scripts\mobile-e2e\screen.ps1 -Restore'
            $code = 4
        }
    }
    Exit-RunLock $lock
}
if ($code -eq 0) { Write-Host "PASSED: $flowName ($Width points, text $Font)" }
elseif ($code -eq 1) { Write-Host 'FAILED' }
exit $code
