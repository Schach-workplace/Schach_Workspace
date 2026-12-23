# Starts the local test server with fictional data. Only on this computer.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\start-server.ps1
#   -Rebuild      build the server again (after a change in backend or frontend)
#   -NoCalls      without LiveKit and the recorder: calls do not work, but it needs less memory
#   -LanIp x      the address of this computer in the Wi-Fi, when it is not found correctly
#   -OnePassword  the added people get the demo password of README.md, so one QA_PASSWORD fits all roles.
#                 Only works before the data is made (first start or reset-data.ps1 -FromEmpty).
#   -Stop         stops the server and the fault switch, the data stays
# Exit codes: 0 fine, 1 stopped, 2 the server runs but some test data is missing.
# See docs\mobile-redesign\TEST_DATA.md. Windows PowerShell 5.1, ASCII only.
param(
    [switch]$Rebuild,
    [switch]$NoCalls,
    [string]$LanIp = '',
    [switch]$OnePassword,
    [switch]$Stop
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'server-common.ps1')
$seed = Join-Path $PSScriptRoot 'seed.mjs'

if ($Stop) {
    Stop-FaultSwitch
    if (Test-Path -LiteralPath $EnvFile) {
        Assert-LocalDocker
        Assert-Compose 'Stopping the test server' @('down', '--remove-orphans')
    }
    Write-Host 'The test server and the fault switch are stopped. The data stays.'
    exit 0
}

Write-Host '1/6 Checks'
$free = [math]::Round((Get-PSDrive -Name C).Free / 1GB, 1)
if ($free -lt $MinimumFreeGB) { Stop-WithText "only $free GB are free on drive C. At least $MinimumFreeGB GB must be free." }
Assert-LocalDocker

$volume = "${Project}_postgres_data"
if (-not (Read-Settings)['E2E_POSTGRES_PASSWORD'] -and (Get-DockerText @('volume', 'inspect', '--format', '{{.Name}}', $volume))) {
    Stop-WithText 'there is an old test database, but its password file is gone. Run reset-data.ps1 -FromEmpty.'
}
if (-not $NoCalls) {
    if (-not $LanIp) { $LanIp = Find-LanAddress }
    if (-not (Test-PrivateAddress $LanIp)) { Stop-WithText 'no private Wi-Fi or network address was found. Use -LanIp with the address of this computer, or -NoCalls.' }
}
Save-Settings (-not $NoCalls) $LanIp
Write-TextFile $DockerLog ''
Assert-Compose 'Reading the Docker files' @('config', '--quiet')

Write-Host '2/6 Server image'
$hasImage = [bool](Get-DockerText @('image', 'inspect', '--format', '{{.Id}}', $Image))
if ($Rebuild -or -not $hasImage) {
    Write-Host "    Building. This takes some minutes, see $DockerLog"
    Assert-Compose 'Building the server' @('build', 'app')
}
$needed = @((Get-ComposeText @('config', '--images')) -split "`n" | Where-Object { $_ } | Sort-Object -Unique)
$missing = @($needed | Where-Object { -not (Get-DockerText @('image', 'inspect', '--format', '{{.Id}}', $_)) })
if ($missing.Count -gt 0) { Write-Host "    Docker downloads: $($missing -join ', ')" }

Write-Host '3/6 Database, scanner, test AI and server'
Assert-Compose 'Starting the test server' @('up', '-d', '--no-build', '--remove-orphans')
Wait-Server

Write-Host '4/6 Fault switch'
Start-FaultSwitch

Write-Host '5/6 Test data'
$result = 0
if (Test-DataCopy) {
    Write-Host '    The data is already there.'
    if ((Get-DataCopyDate) -ne (Get-Date -Format 'yyyy-MM-dd')) { Write-Host '    It is from another day. For fresh dates run reset-data.ps1' }
}
else {
    $oldPassword = $env:E2E_PASSWORD
    try {
        if ($OnePassword) {
            $found = Select-String -LiteralPath (Join-Path $RepoRoot 'README.md') -Pattern '`founder@schach\.demo`\s*\|\s*`([^`]+)`' | Select-Object -First 1
            if (-not $found) { Stop-WithText 'README.md does not show the demo password any more. Set E2E_PASSWORD yourself.' }
            $env:E2E_PASSWORD = $found.Matches[0].Groups[1].Value
        }
        & node $seed
        $result = $LASTEXITCODE
    }
    finally { $env:E2E_PASSWORD = $oldPassword }
    if ($result -ne 0 -and $result -ne 2) { Stop-WithText 'the test data is not complete. Start it again after the problem above is solved.' }

    # The interface has no way to give a temporary password to a new person. This is the only direct change in the
    # local test database.
    Invoke-Database 'Setting the temporary password mark' $Database @("UPDATE users SET password_change_required = true WHERE email = 'divya@schach.demo'")

    if ($result -eq 0) {
        Write-Host '6/6 Copy for a fast reset'
        Save-DataCopy
    }
    else {
        Write-Host '6/6 No copy for a fast reset, because some items failed. Start it again to try only these items.'
    }
}

Write-Host ''
Write-Host "Server:       $ServerUrl   (web app, on this computer)"
Write-Host "Fault switch: $SwitchUrl   (use this one on the phone)"
Write-Host 'Phone:        adb reverse tcp:18090 tcp:18090'
if ($NoCalls) { Write-Host 'Calls:        off' }
else { Write-Host "Calls:        sound and picture use $LanIp, ports 7881 (TCP) and 7882 (UDP). The phone must be in the same Wi-Fi." }
Write-Host 'People:       docs\mobile-redesign\TEST_DATA.md'
Write-Host 'Stop:         start-server.ps1 -Stop'
exit $result
