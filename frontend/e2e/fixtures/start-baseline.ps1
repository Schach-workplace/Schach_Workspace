# Launch from a separately built Vite artifact and the API build stage.
param(
  [Parameter(Mandatory)] [string] $WebDist,
  [string] $ApiImage = 'schach-next-baseline-api:53227560',
  [ValidateRange(18110, 18119)] [int] $Port = 18110,
  [string] $ProxyOrigin = 'http://127.0.0.1:18120,http://127.0.0.1:18125',
  [switch] $PageSessions,
  [switch] $SecureCookies,
  [switch] $NativeAssociations
)
$ErrorActionPreference = 'Stop'
$webRoot = (Resolve-Path -LiteralPath $WebDist).Path
if (!(Test-Path -LiteralPath (Join-Path $webRoot 'index.html'))) { throw 'WebDist must contain an index.html' }
$base = "http://127.0.0.1:$Port"
$name = "schach-next-baseline-$Port"
$pageSessionFlag = $PageSessions.IsPresent.ToString().ToLowerInvariant()
$secureCookieFlag = ($PageSessions.IsPresent -or $SecureCookies.IsPresent).ToString().ToLowerInvariant()
$fixtureKey = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
if ($LASTEXITCODE) { throw 'Could not create the disposable fixture MFA key' }
$dockerArgs = @(
  'run', '--rm', '-d', '--name', $name, '--label', 'schach.fixture=nextjs-bun-t00',
  '-p', "127.0.0.1:${Port}:8080", '--tmpfs', '/qa', '-v', "${webRoot}:/qa-web:ro",
  '-e', "ALLOWED_ORIGINS=$base,$ProxyOrigin",
  '-e', "WORKSPACE_PAGE_SESSIONS=$pageSessionFlag",
  '-e', "SECURE_COOKIES=$secureCookieFlag",
  '-e', "MFA_ENCRYPTION_KEY=$fixtureKey",
  '-e', 'DISABLE_SCHEDULER=true'
)
if ($NativeAssociations) {
  $fingerprint = ('AB:' * 31) + 'AB'
  $dockerArgs += @(
    '-e', 'WORKSPACE_APPLE_APP_ID_PREFIX=LOCALQA001',
    '-e', "WORKSPACE_PLAY_SIGNING_SHA256=$fingerprint"
  )
}
docker @dockerArgs --entrypoint /out/workspace $ApiImage --addr :8080 --db /qa/workspace.sqlite --frontend /qa-web --demo
if ($LASTEXITCODE) { throw 'Disposable Docker fixture did not start' }
Write-Output "QA_BASE_URL=$base"
Write-Output "Stop with docker stop $name"
