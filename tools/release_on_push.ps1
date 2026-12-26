param(
  [string]$Remote = 'origin',
  [string]$Url = '',
  [string]$RefsFile = '',
  [switch]$WaitForPush,
  [string]$Commit = ''
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $projectRoot 'build'
$logPath = Join-Path $buildDir 'release-on-push.log'
$pendingNamePath = Join-Path $buildDir 'publish-name.txt'
$pendingReleasePath = Join-Path $buildDir 'publish-release.txt'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Log([string]$message) {
  if (-not (Test-Path -LiteralPath $buildDir)) {
    New-Item -ItemType Directory -Path $buildDir | Out-Null
  }
  $line = '{0} {1}{2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message, [Environment]::NewLine
  [System.IO.File]::AppendAllText($logPath, $line, $utf8NoBom)
}

function Clear-Pending {
  Remove-Item -LiteralPath $pendingNamePath, $pendingReleasePath -Force -ErrorAction SilentlyContinue
}

if (-not $WaitForPush) {
  # Pre-push: if main is being pushed and a release is pending, start a detached waiter.
  try {
    if (-not $RefsFile -or -not (Test-Path -LiteralPath $RefsFile)) { exit 0 }
    $lines = @(Get-Content -LiteralPath $RefsFile)
    $mainLine = $lines | Where-Object { $_ -match '^refs/heads/main[ \t]' } | Select-Object -First 1
    if (-not $mainLine) { exit 0 }
    if (-not (Test-Path -LiteralPath $pendingNamePath) -or -not (Test-Path -LiteralPath $pendingReleasePath)) { exit 0 }
    $tag = (Get-Content -LiteralPath $pendingReleasePath -Raw).Trim()
    if (-not $tag) { exit 0 }
    $parts = $mainLine -split '\s+'
    $sha = $parts[1]
    if (-not $sha -or $sha -match '^0+$') { exit 0 }
    $argList = @(
      '-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', $PSCommandPath,
      '-WaitForPush',
      '-Commit', $sha,
      '-Remote', $Remote
    )
    Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -WorkingDirectory $projectRoot -WindowStyle Hidden
    exit 0
  } catch {
    exit 0
  }
}

# Detached waiter: wait for the push to land, then create the GitHub Release.
try {
  if (-not (Test-Path -LiteralPath $pendingNamePath) -or -not (Test-Path -LiteralPath $pendingReleasePath)) {
    Write-Log 'Publish skipped: no pending release.'
    exit 0
  }
  $tag = (Get-Content -LiteralPath $pendingReleasePath -Raw).Trim()
  $name = (Get-Content -LiteralPath $pendingNamePath -Raw).Trim()
  if (-not $tag -or -not $name -or -not $Commit) {
    Write-Log 'Publish failed: missing tag, title, or commit.'
    exit 1
  }
  $zipPath = Join-Path $projectRoot ('dist\' + $tag + '.zip')
  if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) {
    Write-Log "Publish failed: release zip not found at $zipPath"
    exit 1
  }

  $deadline = (Get-Date).AddMinutes(5)
  $landed = $false
  while ((Get-Date) -lt $deadline) {
    $remoteMain = (& git ls-remote $Remote refs/heads/main 2>$null | Select-Object -First 1)
    if ($remoteMain) {
      $remoteSha = ($remoteMain -split '\s+')[0]
      if ($remoteSha -ieq $Commit) { $landed = $true; break }
    }
    Start-Sleep -Seconds 3
  }
  if (-not $landed) {
    Write-Log "Publish skipped: $Remote main did not reach $Commit within 5 minutes."
    exit 1
  }

  if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    Write-Log 'Publish failed: GitHub CLI (gh) was not found. Install it and run gh auth login.'
    exit 1
  }
  $notes = "PackAPK tester build: $name. Download the zip, extract it, and double-click PackAPK.exe. See README.txt inside for steps."
  $output = & gh release create $tag $zipPath --title $name --notes $notes 2>&1
  if ($LASTEXITCODE -ne 0) {
    Write-Log ("Publish failed: gh exited with {0}: {1}" -f $LASTEXITCODE, ($output -join ' '))
    exit 1
  }
  Write-Log "Published release $tag ($name) from dist\$tag.zip"
  Clear-Pending
  exit 0
} catch {
  Write-Log ("Publish failed: {0}" -f $_.Exception.Message)
  exit 1
}
