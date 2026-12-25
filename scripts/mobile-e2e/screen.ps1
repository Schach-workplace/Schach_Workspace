# Sets the width and the text size of the phone for a test, and puts the old values back.
#   screen.ps1 -Save                       remember the values of the owner
#   screen.ps1 -Set -Width 390 -Font 1.0   390 or 360 points wide, text 1.0 or 2.0 (saves first)
#   screen.ps1 -Restore                    put the values of the owner back
# Changes only "wm density" and "font_scale". Exit codes: 0 done, 1 error, 3 no usable phone.
param(
    [switch]$Save,
    [switch]$Set,
    [switch]$Restore,
    [ValidateSet(390, 360)][int]$Width = 390,
    [ValidateSet(1.0, 2.0)][double]$Font = 1.0,
    [switch]$FromRunner   # only run.ps1 uses this: it already has the lock
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tools.ps1')
$stateFile = Join-Path $script:DataDir "screen-before$script:Lane.json"

function Read-SavedScreen {
    if (-not (Test-Path -LiteralPath $stateFile)) { return $null }
    $saved = ConvertFrom-Json ([System.IO.File]::ReadAllText($stateFile))
    if (-not $saved.serial) { throw "The saved values in $stateFile cannot be read. Look at the file. It is not changed." }
    return $saved
}

function Save-Screen([string]$Serial) {
    $saved = Read-SavedScreen
    if ($saved) {
        # A change is still active. The phone shows test values now, so the file must stay as it is.
        if ($saved.serial -ne $Serial) { throw "The values of another phone are still saved in $stateFile. Connect that phone and run screen.ps1 -Restore." }
        Write-Host 'The values of the owner are already saved. They stay as they are.'
        return
    }
    $now = Get-PhoneScreen $Serial
    $json = ConvertTo-Json ([pscustomobject]@{ serial = $Serial; density = $now.Override; font = $now.Font; savedAt = (Get-Date).ToString('s') })
    $null = New-Item -ItemType Directory -Force -Path $script:DataDir
    # First a second file, then rename: a stop in the middle leaves no half file.
    [System.IO.File]::WriteAllText("$stateFile.new", $json)
    Move-Item -LiteralPath "$stateFile.new" -Destination $stateFile -Force
    $density = if ($now.Override) { $now.Override } else { "none, the phone has $($now.PhysicalDensity)" }
    $text = if ($now.Font) { $now.Font } else { 'not set' }
    Write-Host "Saved: density override $density, text size $text."
}

function Set-Density([string]$Serial, $Value) {
    $text = if ($Value) { "$Value" } else { 'reset' }
    $null = Invoke-Adb -Serial $Serial -Arguments @('shell', 'wm', 'density', $text)
}

function Set-Font([string]$Serial, $Value) {
    if ($Value) { $null = Invoke-Adb -Serial $Serial -Arguments @('shell', 'settings', 'put', 'system', 'font_scale', "$Value") }
    else { $null = Invoke-Adb -Serial $Serial -Arguments @('shell', 'settings', 'delete', 'system', 'font_scale') }
}

$code = 1
$lock = $null
try {
    if (@($Save, $Set, $Restore | Where-Object { $_ }).Count -ne 1) { throw 'Use one of -Save, -Set or -Restore.' }
    if ($Restore -and -not (Test-Path -LiteralPath $stateFile)) {
        Write-Host 'Nothing to put back: no change is active.'
        exit 0
    }
    if (-not $FromRunner) {
        $lock = Enter-RunLock -Label 'screen.ps1' -WaitSeconds 0
        if (-not $lock) { throw (New-Object System.OperationCanceledException 'a test uses the phone now') }
    }
    $phone = Get-MobilePhone
    # Putting values back also works on a locked phone.
    if ($phone.Status -ne 'ready' -and -not ($Restore -and $phone.Status -eq 'locked')) {
        throw (New-Object System.OperationCanceledException $phone.Message)
    }
    $serial = $phone.Serial

    if ($Save) { Save-Screen $serial }

    if ($Set) {
        Save-Screen $serial
        $density = [int][math]::Round((Get-PhoneScreen $serial).Width * 160 / $Width)
        $fontText = $Font.ToString('0.0', [Globalization.CultureInfo]::InvariantCulture)
        Set-Density $serial $density
        Set-Font $serial $fontText
        $now = Get-PhoneScreen $serial
        $active = if ($now.Override) { $now.Override } else { $now.PhysicalDensity }
        if ($active -ne $density -or [double]::Parse("0$($now.Font)", [Globalization.CultureInfo]::InvariantCulture) -ne $Font) {
            throw 'The phone did not take the new width or text size. Some phones need "USB debugging (Security settings)".'
        }
        $real = ($now.Width * 160 / $density).ToString('0.00', [Globalization.CultureInfo]::InvariantCulture)
        Write-Host "Set: $real points wide (density $density), text size $fontText."
    }

    if ($Restore) {
        $saved = Read-SavedScreen
        if ($saved.serial -ne $serial) { throw 'The saved values belong to another phone. Connect that phone.' }
        Set-Density $serial $saved.density
        Set-Font $serial $saved.font
        $now = Get-PhoneScreen $serial
        if ("$($now.Override)" -ne "$($saved.density)" -or "$($now.Font)" -ne "$($saved.font)") {
            throw "The phone does not have its old values yet. They are kept in $stateFile."
        }
        Remove-Item -LiteralPath $stateFile
        Write-Host 'The phone has its old width and text size again.'
    }
    $code = 0
}
catch [System.OperationCanceledException] {
    Write-Host "NOT DONE: $($_.Exception.Message)"
    $code = 3
}
catch {
    Write-Host "ERROR: $($_.Exception.Message)"
    $code = 1
}
finally { Exit-RunLock $lock }
exit $code
