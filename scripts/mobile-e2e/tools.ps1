# Tools for the tests on the Android phone. Use it with a dot:  . .\scripts\mobile-e2e\tools.ps1
# Sets JAVA_HOME, ANDROID_HOME and PATH for this PowerShell process only. Nothing is saved in Windows.
# Windows PowerShell 5.1, ASCII only.

$script:RepoRoot = Split-Path (Split-Path $PSScriptRoot)
$script:DataDir = Join-Path $script:RepoRoot 'data\mobile-e2e'   # ignored by git (/data/)

# Only for run.test.mjs: a folder with adb.mjs and maestro.mjs that play the phone. Never set it by hand.
$script:TestDir = $env:MOBILE_E2E_TEST_DIR
if ($script:TestDir) { $script:DataDir = $script:TestDir }
# A second phone at the same time: MOBILE_LANE=2 gives its run an own lock and an own note of the old screen values.
$script:Lane = if ($env:MOBILE_LANE -match '^[2-9]$') { "-$env:MOBILE_LANE" } else { '' }

function Find-Maestro {
    $folders = @(
        'D:\SchachMobileQA\maestro',
        "$env:USERPROFILE\AppData\Local\SchachMobileQA\maestro",
        "$env:USERPROFILE\.maestro",
        "$env:USERPROFILE\scoop\apps\maestro\current"
    )
    foreach ($folder in $folders) {
        if (@(Get-ChildItem -Path "$folder\lib" -Filter 'maestro-cli-*.jar' -ErrorAction SilentlyContinue).Count -gt 0) {
            return $folder
        }
    }
    return $null
}

function Initialize-MobileTools {
    $env:JAVA_HOME = 'D:\SchachMobileQA\jdk\jdk-21.0.13.1+2'
    $env:ANDROID_HOME = 'D:\SchachMobileQA\android-sdk'
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    # Maestro sends usage data by default. Not from here.
    $env:MAESTRO_CLI_NO_ANALYTICS = '1'
    $env:MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED = 'true'
    $script:MaestroHome = Find-Maestro
    $script:JavaPath = "$env:JAVA_HOME\bin\java.exe"
    $script:AdbPath = "$env:ANDROID_HOME\platform-tools\adb.exe"
    $add = @("$env:JAVA_HOME\bin", "$env:ANDROID_HOME\platform-tools")
    if ($script:MaestroHome) { $add += "$($script:MaestroHome)\bin" }
    $now = $env:PATH -split ';'
    $new = @($add | Where-Object { $now -notcontains $_ })
    if ($new.Count -gt 0) { $env:PATH = ($new + $now) -join ';' }
}

function Test-MobileTools {
    # Returns a text for each missing tool.
    if ($script:TestDir) { return }
    if (-not (Test-Path -LiteralPath $script:AdbPath)) { "adb is not at $($script:AdbPath)" }
    if (-not (Test-Path -LiteralPath $script:JavaPath)) { "Java is not at $($script:JavaPath)" }
    if (-not $script:MaestroHome) { 'Maestro was not found' }
}

function Invoke-Adb {
    # Returns Code (exit code) and Lines (output without empty lines).
    param([string[]]$Arguments, [string]$Serial)
    $all = @()
    if ($Serial) { $all += '-s', $Serial }
    $all += $Arguments
    if ($script:TestDir) { $output = & node (Join-Path $script:TestDir 'adb.mjs') @all }
    else { $output = & $script:AdbPath @all }
    $code = $LASTEXITCODE
    $lines = @($output | ForEach-Object { "$_".TrimEnd() } | Where-Object { $_ -ne '' })
    return [pscustomobject]@{ Code = $code; Lines = $lines }
}

function Start-AdbServer {
    if ($script:TestDir) { return }
    # Started without reading its output: the server keeps the output open and the script would wait forever.
    $process = Start-Process -FilePath $script:AdbPath -ArgumentList 'start-server' -WindowStyle Hidden -PassThru
    $null = $process.WaitForExit(30000)
}

function Get-MobilePhone {
    # Status: none, unauthorised, offline, more-than-one, locked or ready. Reads only.
    function New-Result([string]$Status, [string]$Message, [string]$Serial) {
        return [pscustomobject]@{ Status = $Status; Message = $Message; Serial = $Serial }
    }
    if (-not $script:TestDir -and -not (Test-Path -LiteralPath $script:AdbPath)) {
        return New-Result 'none' "adb is not at $($script:AdbPath)" ''
    }
    Start-AdbServer
    $list = Invoke-Adb -Arguments @('devices')
    if ($list.Code -ne 0) { return New-Result 'none' 'adb does not answer' '' }
    $found = @()
    foreach ($line in $list.Lines) {
        if ($line -match '^(\S+)\t(.+)$') { $found += [pscustomobject]@{ Serial = $Matches[1]; State = $Matches[2].Trim() } }
    }
    # With two phones, or one phone on USB and Wi-Fi: MOBILE_SERIAL says which one this run uses.
    if ($env:MOBILE_SERIAL) { $found = @($found | Where-Object { $_.Serial -eq $env:MOBILE_SERIAL }) }
    if ($found.Count -eq 0) { return New-Result 'none' 'no phone is connected over USB' '' }
    if ($found.Count -gt 1) { return New-Result 'more-than-one' "$($found.Count) devices are connected, only one is allowed" '' }
    $serial = $found[0].Serial
    if ($found[0].State -eq 'unauthorized') {
        return New-Result 'unauthorised' 'the phone does not allow USB debugging from this computer yet (answer the question on the phone)' ''
    }
    if ($found[0].State -ne 'device') { return New-Result 'offline' "the phone is not ready (adb says: $($found[0].State))" '' }

    # Filtered on the phone, so that nothing about other apps reaches this computer.
    $query = "dumpsys activity activities | grep -i KeyguardShowing; " +
        "dumpsys window | grep -iE 'DreamingLockscreen|KeyguardShowing|ShowingLockscreen'; " +
        "dumpsys power | grep mWakefulness="
    $state = (Invoke-Adb -Serial $serial -Arguments @('shell', $query)).Lines -join "`n"
    if ($state -match 'mWakefulness=(\w+)' -and $Matches[1] -ne 'Awake') {
        return New-Result 'locked' 'the screen of the phone is off' $serial
    }
    if ($state -match '(?i)(KeyguardShowing|DreamingLockscreen|ShowingLockscreen)=true') {
        return New-Result 'locked' 'the phone is locked' $serial
    }
    if ($state -notmatch '(?i)(KeyguardShowing|DreamingLockscreen|ShowingLockscreen)=false') {
        return New-Result 'locked' 'it is not clear if the phone is locked, so it is not used' $serial
    }
    return New-Result 'ready' 'the phone is ready' $serial
}

function Get-PhoneScreen {
    # Width in pixels, density override (or $null) and text size (or $null if the phone has none saved).
    param([string]$Serial)
    $size = (Invoke-Adb -Serial $Serial -Arguments @('shell', 'wm', 'size')).Lines -join "`n"
    $density = (Invoke-Adb -Serial $Serial -Arguments @('shell', 'wm', 'density')).Lines -join "`n"
    $font = Invoke-Adb -Serial $Serial -Arguments @('shell', 'settings', 'get', 'system', 'font_scale')
    # Some phones draw with fewer pixels than the screen has ("Override size"). The app gets those.
    if ($size -match 'Override size:\s*(\d+)x(\d+)' -or $size -match 'Physical size:\s*(\d+)x(\d+)') {
        $width = [math]::Min([int]$Matches[1], [int]$Matches[2])
    }
    else { throw 'The width of the phone could not be read.' }
    if ($density -notmatch 'Physical density:\s*(\d+)') { throw 'The density of the phone could not be read.' }
    $physical = [int]$Matches[1]
    $override = $null
    if ($density -match 'Override density:\s*(\d+)') { $override = [int]$Matches[1] }
    $fontText = "$($font.Lines | Select-Object -First 1)".Trim()
    if ($font.Code -ne 0 -or $fontText -notmatch '^(null|\d+([.]\d+)?)$') { throw 'The text size of the phone could not be read.' }
    if ($fontText -eq 'null') { $fontText = $null }
    return [pscustomobject]@{ Width = $width; PhysicalDensity = $physical; Override = $override; Font = $fontText }
}

function Test-LocalServerUrl {
    # Only this computer. The phone reaches it through "adb reverse".
    param([string]$Url)
    $uri = $null
    if (-not [Uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$uri)) { return $false }
    return (@('http', 'https') -contains $uri.Scheme) -and (@('127.0.0.1', 'localhost') -contains $uri.Host) -and
        $uri.UserInfo -eq '' -and $uri.PathAndQuery -eq '/' -and $uri.Fragment -eq ''
}

function Test-LocalPort {
    param([int]$Port)
    $client = New-Object System.Net.Sockets.TcpClient
    try { return $client.ConnectAsync('127.0.0.1', $Port).Wait(3000) }
    catch { return $false }
    finally { $client.Dispose() }
}

# ---- Lock: only one run at a time ----
# The run keeps the lock file open for writing. Windows allows that only once and ends it when the
# process ends, also after a crash. The PID inside tells who has it. The file is never deleted.

function Get-ProcessStart {
    param([int]$Id)
    try { return [System.Diagnostics.Process]::GetProcessById($Id).StartTime.Ticks.ToString() } catch { return '' }
}

function Test-RecordedProcess {
    # True if the process with this PID still runs and is the same one (Windows uses old PIDs again).
    param($Id, $Start)
    if (-not $Id) { return $false }
    try { $process = [System.Diagnostics.Process]::GetProcessById([int]$Id) } catch { return $false }
    try { return $process.StartTime.Ticks.ToString() -eq "$Start" } catch { return $true }
}

function Write-RunLock {
    param($Lock, [int]$ChildId)
    $Lock.Info.childPid = $ChildId
    $Lock.Info.childStart = if ($ChildId) { Get-ProcessStart $ChildId } else { '' }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $Lock.Info -Compress))
    $Lock.Stream.SetLength(0)
    $Lock.Stream.Write($bytes, 0, $bytes.Length)
    $Lock.Stream.Flush($true)
}

function Read-RunLock {
    param([System.IO.Stream]$Stream)
    $Stream.Position = 0
    $bytes = New-Object byte[] $Stream.Length
    $count = $Stream.Read($bytes, 0, $bytes.Length)
    try { return ConvertFrom-Json ([System.Text.Encoding]::UTF8.GetString($bytes, 0, $count)) } catch { return $null }
}

function Enter-RunLock {
    # Returns the lock, or $null if another run still has it after WaitSeconds.
    param([string]$Label, [int]$WaitSeconds)
    $null = New-Item -ItemType Directory -Force -Path $script:DataDir
    $path = Join-Path $script:DataDir "run$script:Lane.lock"
    $deadline = (Get-Date).AddSeconds($WaitSeconds)
    $told = $false
    while ($true) {
        $stream = $null
        $owner = $null
        try { $stream = New-Object System.IO.FileStream($path, 'OpenOrCreate', 'ReadWrite', 'Read') }
        catch { if ($_.Exception.GetBaseException() -isnot [System.IO.IOException]) { throw } }
        if ($stream) {
            $owner = Read-RunLock $stream
            # A runner that was killed can leave its Maestro behind, which still uses the phone.
            $alive = $owner -and ((Test-RecordedProcess $owner.pid $owner.start) -or (Test-RecordedProcess $owner.childPid $owner.childStart))
            if (-not $alive) {
                if ($owner) { Write-Host "The lock of an earlier run (PID $($owner.pid)) was left over. That process is gone, so this run takes it." }
                $lock = [pscustomobject]@{
                    Stream = $stream
                    Info = [pscustomobject]@{ pid = $PID; start = (Get-ProcessStart $PID); label = $Label; childPid = 0; childStart = '' }
                }
                Write-RunLock $lock 0
                return $lock
            }
            $stream.Dispose()
        }
        else {
            try {
                $reader = New-Object System.IO.FileStream($path, 'Open', 'Read', 'ReadWrite')
                try { $owner = Read-RunLock $reader } finally { $reader.Dispose() }
            }
            catch { $owner = $null }
        }
        if ((Get-Date) -ge $deadline) { return $null }
        if (-not $told) {
            $who = if ($owner) { "PID $($owner.pid), $($owner.label)" } else { 'another process' }
            Write-Host "WAITING: the phone is in use by $who."
            $told = $true
        }
        Start-Sleep -Milliseconds 500
    }
}

function Exit-RunLock {
    param($Lock)
    if (-not $Lock) { return }
    try { $Lock.Stream.SetLength(0) } finally { $Lock.Stream.Dispose() }
}

function ConvertTo-ProcessArgument {
    # Quotes one argument the way Windows programs read it.
    param([string]$Value)
    $text = [regex]::Replace($Value, '(\\*)"', '$1$1\"')
    $text = [regex]::Replace($text, '(\\+)$', '$1$1')
    return '"' + $text + '"'
}

Initialize-MobileTools
