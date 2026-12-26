param(
  [Parameter(Mandatory = $true)][string]$Name,
  [Parameter(Mandatory = $true)][string]$Version,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$exePath = Join-Path $projectRoot 'release\PackAPK.exe'
if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
  throw 'release\PackAPK.exe was not found. Run npm run exe first.'
}

$releaseName = $Name.Trim()
if ([string]::IsNullOrWhiteSpace($releaseName)) {
  throw 'Release name cannot be empty.'
}
if ($releaseName -eq '..' -or $releaseName -match '[\x00-\x1F\x7F\\/:*?"<>|~^\[\]{}@]') {
  throw 'Release name contains characters that are not allowed.'
}
$tag = [regex]::Replace($releaseName, ' +', '-')

$distDir = Join-Path $projectRoot 'dist'
if (-not (Test-Path -LiteralPath $distDir -PathType Container)) {
  New-Item -ItemType Directory -Path $distDir | Out-Null
}
$zipPath = Join-Path $distDir ($tag + '.zip')
if ((Test-Path -LiteralPath $zipPath) -and -not $Force) {
  throw "Release zip already exists: $zipPath. Use -Force only after checking it is safe to replace."
}

$templatePath = Join-Path $projectRoot 'tools\testerReadme.txt'
if (-not (Test-Path -LiteralPath $templatePath -PathType Leaf)) {
  throw 'tools\testerReadme.txt was not found.'
}
$template = [System.IO.File]::ReadAllText($templatePath)
$releaseTitle = "$releaseName (Windows 64-bit)"
$readme = $template.Replace('{{NAME}}', $releaseName)
$readme = $readme.Replace('{{UNDERLINE}}', ('=' * $releaseTitle.Length))
$readme = $readme.Replace('{{VERSION}}', $Version)
if ($readme.Contains('{{')) {
  throw 'tools\testerReadme.txt still contains an unfilled placeholder.'
}

function Test-SecretContent([string]$text) {
  $patterns = @(
    'AKIA[0-9A-Z]{16}',
    'ASIA[0-9A-Z]{16}',
    'sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}',
    'gh[pousr]_[A-Za-z0-9]{20,}',
    'github_pat_[A-Za-z0-9_]{20,}',
    'AIza[0-9A-Za-z_-]{30,}',
    'xox[baprs]-[A-Za-z0-9-]{10,}',
    '-----BEGIN [A-Z ]*PRIVATE KEY-----'
  )
  foreach ($pattern in $patterns) {
    if ([regex]::IsMatch($text, $pattern)) { return $true }
  }
  return $false
}

function Test-ForbiddenName([string]$name) {
  return [regex]::IsMatch($name, '(?i)(^|/)(\.env(\..*)?|id_rsa.*|id_ed25519.*|credentials(\.json)?|.*\.(pem|key|pfx|p12))$')
}

function Get-PayloadEntries([string]$exeFilePath) {
  $bytes = [System.IO.File]::ReadAllBytes($exeFilePath)
  $text = [System.Text.Encoding]::GetEncoding(28591).GetString($bytes)
  $index = $text.IndexOf('PAPK1', [System.StringComparison]::Ordinal)
  while ($index -ge 0) {
    if ($index + 12 -le $bytes.Length) {
      $length = [BitConverter]::ToUInt32($bytes, $index + 8)
      if ($length -gt 0 -and ($index + 12 + $length) -le $bytes.Length) {
        $json = [System.Text.Encoding]::UTF8.GetString($bytes, $index + 12, [int]$length)
        if ($json.StartsWith('{"version":')) {
          try {
            $header = $json | ConvertFrom-Json
            if ($header.files) {
              return @($header.files | ForEach-Object { $_.p })
            }
          } catch { }
        }
      }
    }
    $index = $text.IndexOf('PAPK1', $index + 1, [System.StringComparison]::Ordinal)
  }
  return @()
}

$staging = Join-Path ([System.IO.Path]::GetTempPath()) ('packapk-release-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null
$zipCreated = $false
try {
  Copy-Item -LiteralPath $exePath -Destination (Join-Path $staging 'PackAPK.exe')

  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText((Join-Path $staging 'README.txt'), $readme, $utf8NoBom)

  if ($Force) {
    Compress-Archive -Path (Join-Path $staging '*') -DestinationPath $zipPath -Force
  } else {
    Compress-Archive -Path (Join-Path $staging '*') -DestinationPath $zipPath
  }
  $zipCreated = $true

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  try {
    $entries = @($archive.Entries | ForEach-Object { $_.FullName } | Sort-Object)
    $readmeEntry = $archive.GetEntry('README.txt')
    $readmeText = ''
    if ($readmeEntry) {
      $reader = New-Object System.IO.StreamReader($readmeEntry.Open(), [System.Text.Encoding]::UTF8)
      try { $readmeText = $reader.ReadToEnd() } finally { $reader.Dispose() }
    }
  } finally {
    $archive.Dispose()
  }
  $expected = @('PackAPK.exe', 'README.txt')
  if (($entries -join ',') -ne ($expected -join ',')) {
    throw "Unexpected zip contents: $($entries -join ', ')"
  }
  foreach ($entry in $entries) {
    if ($entry -ne 'PackAPK.exe' -and $entry -ne 'README.txt' -and (Test-ForbiddenName $entry)) {
      throw "Package contains a forbidden file: $entry"
    }
  }
  if (Test-SecretContent $readmeText) {
    throw 'Secret check failed: README.txt looks like it contains an API key or private key. The zip was deleted.'
  }
  $payloadEntries = @(Get-PayloadEntries $exePath)
  foreach ($entry in $payloadEntries) {
    if (Test-ForbiddenName $entry) {
      throw "Secret check failed: the embedded app payload contains a forbidden file ($entry). The zip was deleted."
    }
  }

  $zip = Get-Item -LiteralPath $zipPath
  # .NET instead of Get-FileHash, which can be missing when PowerShell 7 starts Windows PowerShell
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($zipPath)
  try { $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
  finally { $stream.Dispose(); $sha.Dispose() }
  Write-Output "Created: $($zip.FullName)"
  Write-Output "Size: $([math]::Round($zip.Length / 1MB, 1)) MB"
  Write-Output "SHA256: $hash"
  Write-Output "Secret check: clean ($($entries.Count) zip entries, $($payloadEntries.Count) payload files)"
} catch {
  if ($zipCreated) {
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
  }
  throw
} finally {
  Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
}
