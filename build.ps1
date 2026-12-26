param(
  [string]$ReleaseName,
  [string]$Version,
  [switch]$SkipTests,
  [switch]$NoBump,
  [switch]$NoRelease
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$buildDir = Join-Path $root 'build'
$pendingName = Join-Path $buildDir 'publish-name.txt'
$pendingRelease = Join-Path $buildDir 'publish-release.txt'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Clear-Pending {
  Remove-Item -LiteralPath $pendingName, $pendingRelease -Force -ErrorAction SilentlyContinue
}

function Write-Step([string]$label) {
  $script:stepNumber++
  $script:currentStep = $label
  Write-Output "[$script:stepNumber/$script:stepTotal] $label..."
}

function Invoke-Step([string]$label, [scriptblock]$action) {
  Write-Step $label
  $global:LASTEXITCODE = 0
  & $action
  if ($LASTEXITCODE -ne 0) { throw "$label failed with exit code $LASTEXITCODE" }
}

function Assert-ValidReleaseName([string]$name) {
  $trimmed = $name.Trim()
  if ([string]::IsNullOrWhiteSpace($trimmed) -or $trimmed -eq '..' -or $trimmed -match '[\x00-\x1F\x7F\\/:*?"<>|~^\[\]{}@]') {
    throw 'Release name contains characters that are not allowed.'
  }
  return $trimmed
}

Clear-Pending
if (-not (Test-Path -LiteralPath $buildDir)) { New-Item -ItemType Directory -Path $buildDir | Out-Null }

# 0. Decide whether to make a release (interactive only when run by hand without flags)
$releaseRequested = $true
if ($NoRelease) {
  $releaseRequested = $false
} elseif ($ReleaseName -and $ReleaseName.Trim() -match '^(?i)no$') {
  $releaseRequested = $false
  $ReleaseName = ''
} elseif (-not $ReleaseName) {
  if (-not [Console]::IsInputRedirected) {
    $answer = Read-Host 'Make a GitHub Release from this build? (y/N)'
    if ($answer -match '^(?i)y(es)?$') {
      $ReleaseName = Read-Host 'Release name? (or no for build only)'
      if ($ReleaseName -match '^(?i)no$') {
        $releaseRequested = $false
        $ReleaseName = ''
      } elseif (-not $ReleaseName.Trim()) {
        $ReleaseName = ''
      }
    } else {
      $releaseRequested = $false
    }
  } else {
    $releaseRequested = $false
  }
}
if ($releaseRequested -and $ReleaseName) {
  $ReleaseName = Assert-ValidReleaseName $ReleaseName
}

$script:stepNumber = 0
$script:currentStep = 'Start'
# version + build, then tests, then (release only) zip + record + git staging
$script:stepTotal = 2
if (-not $SkipTests) { $script:stepTotal += 1 }
if ($releaseRequested) { $script:stepTotal += 3 }

try {
  # 1. Version bump (package.json is the single source of truth)
  Write-Step 'Setting version'
  $pkgPath = Join-Path $root 'package.json'
  $pkgRaw = Get-Content -LiteralPath $pkgPath -Raw
  $current = ([regex]::Match($pkgRaw, '"version":\s*"([^"]*)"')).Groups[1].Value
  if ($Version) {
    $newVersion = $Version
  } elseif ($NoBump) {
    $newVersion = $current
  } else {
    $parts = $current.Split('.')
    $parts[2] = [string]([int]$parts[2] + 1)
    $newVersion = $parts -join '.'
  }
  if ($newVersion -ne $current) {
    $pkgNew = [regex]::Replace($pkgRaw, '"version":\s*"[^"]*"', ('"version": "' + $newVersion + '"'), 1)
    [System.IO.File]::WriteAllText($pkgPath, $pkgNew, $utf8NoBom)
  }
  Write-Output "Version: $newVersion"

  # 2. Tests (skipped with -SkipTests)
  if (-not $SkipTests) {
    Invoke-Step 'Tests' { npm test }
  }

  # 3. Build the standalone exe (this clears build\ and dist\)
  Invoke-Step 'Build exe' { npm run exe }

  if (-not $releaseRequested) {
    Clear-Pending
    Write-Output "Build only (no release zip). App: $(Join-Path $root 'release\PackAPK.exe')"
    exit 0
  }

  # 4. Tester zip
  if (-not $ReleaseName) { $ReleaseName = "PackApk-v$newVersion" }
  $ReleaseName = Assert-ValidReleaseName $ReleaseName
  $tag = [regex]::Replace($ReleaseName, ' +', '-')
  Invoke-Step 'Package zip' { & (Join-Path $root 'scripts\packageRelease.ps1') -Name $ReleaseName -Version $newVersion }
  $zipPath = Join-Path $root ('dist\' + $tag + '.zip')
  if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) {
    throw "Release zip was not created: $zipPath"
  }

  # 5. Record pending release for tools\release_on_push.ps1 (npm run exe clears build\, so recreate it)
  Write-Step 'Recording pending release'
  if (-not (Test-Path -LiteralPath $buildDir)) { New-Item -ItemType Directory -Path $buildDir | Out-Null }
  Set-Content -LiteralPath $pendingName -Value $ReleaseName -Encoding UTF8
  Set-Content -LiteralPath $pendingRelease -Value $tag -Encoding UTF8
  Write-Output "Pending release recorded: $tag"

  # The exe is inside the zip now, so remove the loose copy to keep it out of git
  Remove-Item -LiteralPath (Join-Path $root 'release\PackAPK.exe') -Force
  Write-Output 'Deleted release\PackAPK.exe (it is inside the zip).'

  # 6. Stage changes (never commits or pushes; .gitignore keeps build\, dist\, release\, node_modules and .env out)
  Invoke-Step 'Staging changes in git' { git -C $root add -A }
  Write-Output "Done. Release zip: $zipPath"
} catch {
  Clear-Pending
  Write-Output "FAILED at step: $script:currentStep"
  throw
}
