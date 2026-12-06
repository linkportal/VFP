param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('create', 'list', 'extract')]
  [string]$Action,
  [string]$Root,
  [string]$Zip,
  [string]$Dest
)

# Empacota/lê/extrai o código do projeto para o backup local.
# Usado por scripts/deploy-agent.cjs (somente nesta máquina).

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$ExcludeDirs = @('.git', 'node_modules', 'out', 'dist', '_Bak', 'backups', '.vite', 'coverage', '.cache', 'data', 'logs', 'shell')
$ExcludeFiles = @('.env', '.env.local', '.deploy-token', 'deploy-agent.log', 'Thumbs.db', '.DS_Store')
$ExcludePatterns = @('*.log', '*.tsbuildinfo', '*.db', '*.db-wal', '*.db-shm', '*.sqlite', '*.sqlite3')

function Test-Excluded([string]$relative, [string]$leaf) {
  $segments = $relative -split '[\\/]'
  foreach ($segment in $segments) {
    if ($ExcludeDirs -contains $segment) { return $true }
  }
  if ($ExcludeFiles -contains $leaf) { return $true }
  foreach ($pattern in $ExcludePatterns) {
    if ($leaf -like $pattern) { return $true }
  }
  return $false
}

if ($Action -eq 'create') {
  if (-not $Root -or -not $Zip) { throw 'Informe -Root e -Zip.' }
  $rootFull = (Resolve-Path -LiteralPath $Root).Path.TrimEnd('\')
  $zipFull = [System.IO.Path]::GetFullPath($Zip)
  $zipDir = [System.IO.Path]::GetDirectoryName($zipFull)
  if ($zipDir -and -not (Test-Path -LiteralPath $zipDir)) {
    New-Item -ItemType Directory -Path $zipDir -Force | Out-Null
  }
  if (Test-Path -LiteralPath $zipFull) { Remove-Item -LiteralPath $zipFull -Force }

  $count = 0
  $sourceBytes = 0
  $archive = [System.IO.Compression.ZipFile]::Open($zipFull, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    $files = Get-ChildItem -LiteralPath $rootFull -Recurse -File -Force | Sort-Object FullName
    foreach ($file in $files) {
      $relative = $file.FullName.Substring($rootFull.Length).TrimStart('\', '/')
      if (Test-Excluded $relative $file.Name) { continue }
      $entryName = $relative.Replace('\', '/')
      [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $archive,
        $file.FullName,
        $entryName,
        [System.IO.Compression.CompressionLevel]::Optimal
      )
      $count++
      $sourceBytes += $file.Length
    }
  }
  finally {
    $archive.Dispose()
  }

  $zipInfo = Get-Item -LiteralPath $zipFull
  [pscustomobject]@{
    ok = $true
    action = 'create'
    zip = $zipFull
    entries = $count
    sourceBytes = $sourceBytes
    zipBytes = $zipInfo.Length
  } | ConvertTo-Json -Compress
  exit 0
}

if ($Action -eq 'list') {
  if (-not $Zip) { throw 'Informe -Zip.' }
  $zipFull = [System.IO.Path]::GetFullPath($Zip)
  if (-not (Test-Path -LiteralPath $zipFull)) { throw "Backup nao encontrado: $zipFull" }

  $archive = [System.IO.Compression.ZipFile]::OpenRead($zipFull)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $entries = New-Object System.Collections.Generic.List[object]
  $totalBytes = 0
  try {
    foreach ($entry in $archive.Entries) {
      if ([string]::IsNullOrEmpty($entry.Name)) { continue }
      $stream = $entry.Open()
      $memory = New-Object System.IO.MemoryStream
      try {
        # CopyTo lê a entrada inteira: se o CRC estiver errado, lança erro.
        $stream.CopyTo($memory)
      }
      finally {
        $stream.Dispose()
      }
      $data = $memory.ToArray()
      $memory.Dispose()
      $hash = [System.BitConverter]::ToString($sha.ComputeHash($data)).Replace('-', '').ToLowerInvariant()
      $name = $entry.FullName.Replace('\', '/')
      $entries.Add([pscustomobject]@{ name = $name; size = $data.Length; sha256 = $hash })
      $totalBytes += $data.Length
    }
  }
  finally {
    $sha.Dispose()
    $archive.Dispose()
  }

  [pscustomobject]@{
    ok = $true
    action = 'list'
    zip = $zipFull
    count = $entries.Count
    totalBytes = $totalBytes
    entries = $entries
  } | ConvertTo-Json -Depth 4 -Compress
  exit 0
}

if ($Action -eq 'extract') {
  if (-not $Zip -or -not $Dest) { throw 'Informe -Zip e -Dest.' }
  $zipFull = [System.IO.Path]::GetFullPath($Zip)
  if (-not (Test-Path -LiteralPath $zipFull)) { throw "Backup nao encontrado: $zipFull" }

  $destFull = [System.IO.Path]::GetFullPath($Dest)
  if (Test-Path -LiteralPath $destFull) { Remove-Item -LiteralPath $destFull -Recurse -Force }
  New-Item -ItemType Directory -Path $destFull -Force | Out-Null

  # Recusa caminhos absolutos ou com ".." antes de extrair qualquer coisa.
  $archive = [System.IO.Compression.ZipFile]::OpenRead($zipFull)
  try {
    foreach ($entry in $archive.Entries) {
      $name = $entry.FullName.Replace('\', '/')
      if ([string]::IsNullOrEmpty($name)) { continue }
      if ($name.StartsWith('/') -or $name -match '^[A-Za-z]:') {
        throw "Entrada insegura no backup: $name"
      }
      if (($name -split '/') -contains '..') {
        throw "Entrada insegura no backup: $name"
      }
    }
  }
  finally {
    $archive.Dispose()
  }

  [System.IO.Compression.ZipFile]::ExtractToDirectory($zipFull, $destFull)
  [pscustomobject]@{ ok = $true; action = 'extract'; dest = $destFull } | ConvertTo-Json -Compress
  exit 0
}

throw "Acao desconhecida: $Action"
