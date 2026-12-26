$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

if (-not (Test-Path -LiteralPath 'node_modules')) {
  Write-Output 'Installing locked dependencies...'
  npm ci
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed with exit code $LASTEXITCODE" }
}

Write-Output 'Starting PackAPK (press Ctrl+C to stop)...'
npm run dev
exit $LASTEXITCODE
