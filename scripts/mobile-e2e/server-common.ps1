# Shared parts of start-server.ps1 and reset-data.ps1. Use it with a dot.
# Only the Docker project "workplace-e2e" on this computer is touched. Never prints secrets.
# Windows PowerShell 5.1, ASCII only.

$ProgressPreference = 'SilentlyContinue'
$script:RepoRoot = Split-Path (Split-Path $PSScriptRoot)
$script:DataDir = Join-Path $script:RepoRoot 'data\mobile-e2e'   # ignored by git (/data/)
$script:EnvFile = Join-Path $script:DataDir 'server.env'
$script:DockerLog = Join-Path $script:DataDir 'docker.log'
$script:SwitchFile = Join-Path $script:DataDir 'fault-switch.json'
$script:CopyFile = Join-Path $script:DataDir 'data-copy.json'
$script:Project = 'workplace-e2e'
$script:Image = 'workplace-e2e:local'
$script:Database = 'workplace_test'
$script:DatabaseCopy = 'workplace_test_template'
$script:ServerUrl = 'http://127.0.0.1:18080'
$script:SwitchUrl = 'http://127.0.0.1:18090'
$script:MinimumFreeGB = 15

function Stop-WithText([string]$Text) {
    Write-Host "STOPPED: $Text"
    exit 1
}

function Write-TextFile([string]$Path, [string]$Text) {
    # Without a byte order mark and with Linux line ends, because Docker and Node read these files.
    [IO.File]::WriteAllText($Path, $Text.Replace("`r`n", "`n"), (New-Object Text.UTF8Encoding $false))
}

# ---- Docker ----

function Invoke-Docker([string[]]$Arguments) {
    # Everything that docker says goes into docker.log. Returns only the exit code.
    # PowerShell 5.1 makes errors out of normal stderr lines, so "Continue" is needed here.
    $ErrorActionPreference = 'Continue'
    & docker @Arguments 2>&1 | ForEach-Object { "$_" } | Out-File -FilePath $script:DockerLog -Append -Encoding utf8
    return $LASTEXITCODE
}

function Get-DockerText([string[]]$Arguments) {
    # Returns what docker says, without error lines. Empty when it fails.
    $ErrorActionPreference = 'Continue'
    $text = & docker @Arguments 2>$null
    if ($LASTEXITCODE -ne 0) { return '' }
    return (@($text) -join "`n").Trim()
}

function Assert-LocalDocker {
    foreach ($tool in 'docker', 'node') {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Stop-WithText "$tool was not found on this computer." }
    }
    $endpoint = $env:DOCKER_HOST
    if (-not $endpoint) { $endpoint = Get-DockerText @('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}') }
    if ($endpoint -notmatch '^npipe:') { Stop-WithText 'Refused: Docker is not the one on this computer. These scripts never use another computer.' }
    if (-not (Get-DockerText @('version', '--format', '{{.Server.Version}}'))) { Stop-WithText 'Docker Desktop does not answer. Start it and try again.' }
}

function Get-ComposeArguments([string[]]$Arguments) {
    $files = @('scripts\mobile-e2e\compose.yaml')
    $profiles = @()
    if ((Read-Settings)['E2E_CALLS'] -eq 'true') {
        $files += 'deploy\compose.livekit.yaml', 'deploy\compose.livekit-lan.yaml', 'scripts\mobile-e2e\compose.calls.yaml'
        $profiles = @('--profile', 'recording')
    }
    $all = @('compose', '--project-name', $script:Project, '--project-directory', $script:RepoRoot, '--env-file', $script:EnvFile)
    foreach ($file in $files) { $all += '-f', (Join-Path $script:RepoRoot $file) }
    return $all + $profiles + $Arguments
}

function Invoke-WithoutForeignSettings([scriptblock]$Work) {
    # Variables of this window win over the env file. So hide the ones that Compose would take, then put them back.
    $names = '^(COMPOSE_.*|LIVEKIT_.*|RECORDING_.*|E2E_POSTGRES_PASSWORD|E2E_MFA_KEY|E2E_CURSOR_KEY|E2E_PEOPLE_KEY)$'
    $hidden = @(Get-ChildItem Env: | Where-Object { $_.Name -match $names })
    try {
        foreach ($item in $hidden) { Remove-Item -LiteralPath "Env:$($item.Name)" }
        & $Work
    }
    finally {
        foreach ($item in $hidden) { Set-Item -LiteralPath "Env:$($item.Name)" -Value $item.Value }
    }
}

function Invoke-Compose([string[]]$Arguments) {
    $all = Get-ComposeArguments $Arguments
    return Invoke-WithoutForeignSettings { Invoke-Docker $all }
}

function Get-ComposeText([string[]]$Arguments) {
    $all = Get-ComposeArguments $Arguments
    return Invoke-WithoutForeignSettings { Get-DockerText $all }
}

function Assert-Compose([string]$What, [string[]]$Arguments) {
    if ((Invoke-Compose $Arguments) -eq 0) { return }
    Write-Host "Last lines of ${script:DockerLog}:"
    Get-Content -LiteralPath $script:DockerLog -Tail 15 | ForEach-Object { Write-Host "  $_" }
    Stop-WithText "$What did not work."
}

# ---- Settings and secrets (data\mobile-e2e\server.env) ----

function Read-Settings {
    $values = @{}
    if (Test-Path -LiteralPath $script:EnvFile) {
        foreach ($line in Get-Content -LiteralPath $script:EnvFile) {
            if ($line -match '^([A-Z0-9_]+)=(.*)$') { $values[$Matches[1]] = $Matches[2] }
        }
    }
    return $values
}

function New-Secret([int]$Bytes = 32) {
    $buffer = New-Object byte[] $Bytes
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($buffer) } finally { $random.Dispose() }
    return -join ($buffer | ForEach-Object { $_.ToString('x2') })
}

function Test-PrivateAddress([string]$Address) {
    return $Address -match '^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$'
}

function Find-LanAddress {
    # The address of the network card that has the way to the internet.
    $routes = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object { $_.RouteMetric + $_.InterfaceMetric })
    foreach ($route in $routes) {
        $addresses = @(Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue)
        foreach ($address in $addresses) { if (Test-PrivateAddress $address.IPAddress) { return $address.IPAddress } }
    }
    return ''
}

function Save-Settings([bool]$Calls, [string]$LanAddress) {
    New-Item -ItemType Directory -Force -Path $script:DataDir | Out-Null
    $values = Read-Settings
    foreach ($name in 'E2E_POSTGRES_PASSWORD', 'E2E_MFA_KEY', 'E2E_CURSOR_KEY', 'E2E_PEOPLE_KEY', 'LIVEKIT_API_SECRET') {
        if (-not $values[$name]) { $values[$name] = New-Secret }
    }
    if (-not $values['LIVEKIT_API_KEY']) { $values['LIVEKIT_API_KEY'] = 'e2e' + (New-Secret 6) }
    $values['E2E_CALLS'] = if ($Calls) { 'true' } else { 'false' }
    $values['LIVEKIT_CONFIG_FILE'] = './data/mobile-e2e/livekit.yaml'
    if ($Calls) {
        $values['LIVEKIT_LAN_IP'] = $LanAddress
        $values['LIVEKIT_MEDIA_BIND_IP'] = $LanAddress
        $key = $values['LIVEKIT_API_KEY']
        $livekit = @(
            'port: 7880',
            'bind_addresses: ["0.0.0.0"]',
            'rtc:',
            '  tcp_port: 7881',
            '  udp_port: 7882',
            '  use_external_ip: false',
            'redis:',
            '  address: egress-redis:6379',
            'keys:',
            "  ${key}: $($values['LIVEKIT_API_SECRET'])",
            'webhook:',
            "  api_key: $key",
            '  urls:',
            '    - http://app:8080/api/internal/connect/livekit/webhook',
            'logging:',
            '  level: warn'
        )
        Write-TextFile (Join-Path $script:DataDir 'livekit.yaml') (($livekit -join "`n") + "`n")
    }
    $lines = $values.Keys | Sort-Object | ForEach-Object { "$_=$($values[$_])" }
    Write-TextFile $script:EnvFile ((@('# Local test secrets, made by start-server.ps1. Never commit.') + $lines -join "`n") + "`n")
}

# ---- Server ----

function Wait-Server([int]$Seconds = 180) {
    $until = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $until) {
        try {
            $answer = Invoke-WebRequest -UseBasicParsing -Uri "$($script:ServerUrl)/api/health" -TimeoutSec 3
            if ($answer.StatusCode -eq 200) { return }
        }
        catch { }
        Start-Sleep -Seconds 2
    }
    # The log has mails with links, so it is only saved and not shown.
    $log = Join-Path $script:DataDir 'app.log'
    Write-TextFile $log (Get-ComposeText @('logs', '--no-color', '--tail', '200', 'app'))
    Stop-WithText "the server did not answer in $Seconds seconds. Its log is in $log (do not share it, it can have sign-in links)."
}

function Invoke-Database([string]$What, [string]$Name, [string[]]$Statements) {
    $arguments = @('exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'schach', '-d', $Name)
    foreach ($statement in $Statements) { $arguments += '-c', $statement }
    Assert-Compose $What $arguments
}

function Get-DatabaseText([string]$Name, [string]$Query) {
    return Get-ComposeText @('exec', '-T', 'db', 'psql', '-At', '-U', 'schach', '-d', $Name, '-c', $Query)
}

$script:EndConnections = "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$($script:Database)', '$($script:DatabaseCopy)') AND pid <> pg_backend_pid()"

function Start-App {
    Assert-Compose 'Starting the server' @('up', '-d', '--no-build', '--no-deps', 'app')
    Wait-Server
}

function Test-DataCopy {
    return (Get-DatabaseText 'postgres' "SELECT 1 FROM pg_database WHERE datname = '$($script:DatabaseCopy)'") -eq '1'
}

function Save-DataCopy {
    # A copy of the database and of the uploaded files, so that a reset takes seconds.
    Assert-Compose 'Stopping the server for the copy' @('stop', 'app')
    Assert-Compose 'Copying the files' @('run', '--rm', '-T', '--no-deps', 'files', 'find /copy -mindepth 1 -delete; cp -a /live/. /copy/')
    Invoke-Database 'Copying the database' 'postgres' @(
        $script:EndConnections,
        "DROP DATABASE IF EXISTS $($script:DatabaseCopy)",
        "CREATE DATABASE $($script:DatabaseCopy) TEMPLATE $($script:Database)"
    )
    Write-TextFile $script:CopyFile (@{ date = (Get-Date -Format 'yyyy-MM-dd') } | ConvertTo-Json)
    Start-App
}

function Restore-DataCopy {
    Assert-Compose 'Stopping the server for the reset' @('stop', 'app')
    Invoke-Database 'Putting the database back' 'postgres' @(
        $script:EndConnections,
        "DROP DATABASE IF EXISTS $($script:Database)",
        "CREATE DATABASE $($script:Database) TEMPLATE $($script:DatabaseCopy)"
    )
    Assert-Compose 'Putting the files back' @('run', '--rm', '-T', '--no-deps', 'files', 'find /live/media /live/intakes /live/reports -mindepth 1 -delete; cp -a /copy/. /live/')
    Start-App
}

function Get-DataCopyDate {
    if (-not (Test-Path -LiteralPath $script:CopyFile)) { return '' }
    return (Get-Content -LiteralPath $script:CopyFile -Raw | ConvertFrom-Json).date
}

# ---- Fault switch (proxy.mjs) ----

function Get-FaultSwitch {
    # Only the process that these scripts started. Windows uses a process number again, so the start time must match too.
    if (-not (Test-Path -LiteralPath $script:SwitchFile)) { return $null }
    $saved = Get-Content -LiteralPath $script:SwitchFile -Raw | ConvertFrom-Json
    $process = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq 'node' -and "$($process.StartTime.Ticks)" -eq $saved.started) { return $process }
    return $null
}

function Stop-FaultSwitch {
    $process = Get-FaultSwitch
    if ($process) {
        Stop-Process -Id $process.Id -Force -Confirm:$false
        $process.WaitForExit(5000) | Out-Null
    }
    if (Test-Path -LiteralPath $script:SwitchFile) { Remove-Item -LiteralPath $script:SwitchFile -Confirm:$false }
}

function Start-FaultSwitch {
    Stop-FaultSwitch
    $log = Join-Path $script:DataDir 'fault-switch.log'
    # No redirection here: a redirected child keeps the output of this window open and the caller would wait forever.
    $arguments = '"{0}" --log "{1}"' -f (Join-Path $PSScriptRoot 'proxy.mjs'), $log
    $process = Start-Process -FilePath (Get-Command node).Source -ArgumentList $arguments -WindowStyle Hidden -PassThru
    Start-Sleep -Milliseconds 1500
    if ($process.HasExited) { Stop-WithText "the fault switch did not start. Is something else on $($script:SwitchUrl)? See $log" }
    Write-TextFile $script:SwitchFile (@{ id = $process.Id; started = "$($process.StartTime.Ticks)" } | ConvertTo-Json)
}
