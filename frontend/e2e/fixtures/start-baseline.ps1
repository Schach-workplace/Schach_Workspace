# Launch from a separately built Vite artifact and the API build stage.
param(
  [Parameter(Mandatory)] [string] $WebDist,
  [string] $ApiImage = 'schach-next-baseline-api:53227560',
  [ValidateRange(18110, 18119)] [int] $Port = 18110
)
$ErrorActionPreference = 'Stop'
$webRoot = (Resolve-Path -LiteralPath $WebDist).Path
if (!(Test-Path -LiteralPath (Join-Path $webRoot 'index.html'))) { throw 'WebDist must contain an index.html' }
$base = "http://127.0.0.1:$Port"
$name = "schach-next-baseline-$Port"
docker run --rm -d --name $name --label schach.fixture=nextjs-bun-t00 -p "127.0.0.1:${Port}:8080" --tmpfs /qa -v "${webRoot}:/qa-web:ro" -e "ALLOWED_ORIGINS=$base,http://127.0.0.1:18120,http://127.0.0.1:18125" -e DISABLE_SCHEDULER=true --entrypoint /out/workspace $ApiImage --addr :8080 --db /qa/workspace.sqlite --frontend /qa-web --demo
if ($LASTEXITCODE) { throw 'Disposable Docker fixture did not start' }
Write-Output "QA_BASE_URL=$base"
Write-Output "Stop with docker stop $name"
