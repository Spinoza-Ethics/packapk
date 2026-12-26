$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

if (-not (Test-Path -LiteralPath 'node_modules')) {
  Write-Output 'Installing locked dependencies...'
  npm ci
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE" }
}

$port = if ($env:PORT) { [int]$env:PORT } else { 3000 }
$client = New-Object System.Net.Sockets.TcpClient
try { $client.Connect('127.0.0.1', $port); $inUse = $true } catch { $inUse = $false } finally { $client.Close() }
if ($inUse) {
  Write-Output "Port $port is already in use. PackAPK is probably already running: open http://localhost:$port"
  Write-Output 'To restart it, close the other PackAPK window (or press Ctrl+C there) and run builddev again.'
  exit 1
}

Write-Output 'Starting PackAPK (press Ctrl+C to stop)...'
npm run dev
exit $LASTEXITCODE
