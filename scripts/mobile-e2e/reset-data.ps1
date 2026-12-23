# Puts the test data back to the start. Only the local test server of start-server.ps1.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\mobile-e2e\reset-data.ps1
#   -FromEmpty    delete the test database and make everything new (slower). This happens by itself when
#                 the copy is from another day, because all dates in the data are relative to today.
#   -OnePassword  only together with new data, see start-server.ps1
# Exit codes: 0 fine, 1 stopped, 2 the server runs but some test data is missing.
# Windows PowerShell 5.1, ASCII only.
param([switch]$FromEmpty, [switch]$OnePassword)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'server-common.ps1')
$clock = [Diagnostics.Stopwatch]::StartNew()

Assert-LocalDocker
$settings = Read-Settings
$running = @()
if ($settings.Count -gt 0) { $running = @((Get-ComposeText @('ps', '--status', 'running', '--services')) -split "`n") }

if (-not $FromEmpty) {
    if ($running -notcontains 'db') { Stop-WithText 'the test server does not run. Start it with start-server.ps1 first, or use -FromEmpty.' }
    if ((Get-DatabaseText $Database "SELECT 1 FROM users WHERE id = 'u-founder' AND email = 'founder@schach.demo'") -ne '1') {
        Stop-WithText 'Refused: this database does not have the fictional demo people. Use -FromEmpty to make the test database new.'
    }
    if (-not (Test-DataCopy)) {
        Write-Host 'There is no copy of the data, so everything is made new.'
        $FromEmpty = $true
    }
    elseif ((Get-DataCopyDate) -ne (Get-Date -Format 'yyyy-MM-dd')) {
        Write-Host 'The copy is from another day, so everything is made new with the dates of today.'
        $FromEmpty = $true
    }
}

if ($FromEmpty) {
    if ($settings.Count -gt 0) { Assert-Compose 'Stopping the test server' @('down', '--remove-orphans') }
    # Only the volumes of this test project. The virus list stays, it has no test data.
    $names = 'postgres_data', 'media_data', 'intake_data', 'report_data', 'files_copy', 'recording_staging' | ForEach-Object { "${Project}_$_" }
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    if ((Invoke-Docker (@('volume', 'rm', '--force') + $names)) -ne 0) { Stop-WithText "the old test data could not be deleted. See $DockerLog" }
    foreach ($file in 'data-copy.json', 'seed-state.json', 'mfa.json', 'guest-links.json') {
        $path = Join-Path $DataDir $file
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Confirm:$false }
    }
    $options = @{}
    if ($settings['E2E_CALLS'] -eq 'false') { $options['NoCalls'] = $true }
    if ($OnePassword) { $options['OnePassword'] = $true }
    & (Join-Path $PSScriptRoot 'start-server.ps1') @options
    exit $LASTEXITCODE
}

Write-Host '1/3 Database and files'
Restore-DataCopy
Write-Host '2/3 Fault switch without rules'
Start-FaultSwitch
Write-Host '3/3 New meetings, because "in 10 minutes" must be true again'
& node (Join-Path $PSScriptRoot 'seed.mjs') --meetings
$result = $LASTEXITCODE
if ($result -ne 0 -and $result -ne 2) { Stop-WithText 'the new meetings could not be made.' }
Write-Host "The test data is back. It took $([math]::Round($clock.Elapsed.TotalSeconds)) seconds."
exit $result
