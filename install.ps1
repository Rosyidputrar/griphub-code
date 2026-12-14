# Installer GripHub untuk Windows x64.
#
# Pakai cepat (PowerShell):
#   irm https://raw.githubusercontent.com/Rosyidputrar/griphub-code/griphub-v0/install.ps1 | iex
#
# Override lewat env:
#   GRIPHUB_VERSION      versi rilis tanpa awalan "v" (kosong = latest)
#   GRIPHUB_BASE_URL     basis URL rilis (default: GitHub releases griphub-code)
#
# Tidak perlu admin: binary dipasang ke %LOCALAPPDATA%\griphub dan PATH user.

param(
    [string]$Version = $env:GRIPHUB_VERSION
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Write-Step($Message) { Write-Host $Message }

if (-not [Environment]::Is64BitOperatingSystem) {
    throw "GripHub hanya tersedia untuk Windows x64."
}

if ($env:PROCESSOR_ARCHITECTURE -and $env:PROCESSOR_ARCHITECTURE -notmatch '^(AMD64|ARM64)$') {
    throw "Arsitektur tidak didukung: $env:PROCESSOR_ARCHITECTURE (butuh x64)."
}

$BaseUrl = if ($env:GRIPHUB_BASE_URL) { $env:GRIPHUB_BASE_URL } else {
    'https://github.com/Rosyidputrar/griphub-code/releases'
}
$BaseUrl = $BaseUrl.TrimEnd('/')

$InstallDir = Join-Path $env:LOCALAPPDATA 'griphub'
$Asset = 'griphub-windows-x64.zip'

if ($Version) {
    $Version = $Version.TrimStart('v')
    $ReleaseUrl = "$BaseUrl/download/v$Version"
} else {
    $ReleaseUrl = "$BaseUrl/latest/download"
}

$ArchiveUrl = "$ReleaseUrl/$Asset"
$SumsUrl = "$ReleaseUrl/SHA256SUMS"

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("griphub-install-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

try {
    $ArchivePath = Join-Path $TempDir $Asset
    $SumsPath = Join-Path $TempDir 'SHA256SUMS'

    Write-Step "Mengunduh $Asset ..."
    Invoke-WebRequest -UseBasicParsing -Uri $ArchiveUrl -OutFile $ArchivePath
    Invoke-WebRequest -UseBasicParsing -Uri $SumsUrl -OutFile $SumsPath

    $expected = $null
    foreach ($line in Get-Content $SumsPath) {
        $parts = $line -split '\s+', 2
        if ($parts.Count -eq 2 -and $parts[1].Trim() -eq $Asset) {
            $expected = $parts[0].ToLowerInvariant()
            break
        }
    }
    if (-not $expected) {
        throw "Checksum untuk $Asset tidak ditemukan di SHA256SUMS."
    }

    $actual = (Get-FileHash -Algorithm SHA256 -Path $ArchivePath).Hash.ToLowerInvariant()
    if ($actual -ne $expected) {
        throw "Checksum tidak cocok untuk $Asset (harap: $expected, dapat: $actual)."
    }
    Write-Step "Checksum OK."

    Write-Step "Memasang ke $InstallDir ..."
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    Expand-Archive -Path $ArchivePath -DestinationPath $InstallDir -Force

    $Exe = Join-Path $InstallDir 'griphub.exe'
    if (-not (Test-Path $Exe)) {
        throw "Arsip tidak berisi griphub.exe."
    }

    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @()
    if ($userPath) { $parts = $userPath -split ';' | Where-Object { $_ } }
    if ($parts -notcontains $InstallDir) {
        $newPath = (@($parts) + $InstallDir) -join ';'
        [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
        Write-Step "Menambahkan $InstallDir ke PATH user. Buka terminal baru agar berlaku."
    }

    & $Exe --version
    if ($LASTEXITCODE -ne 0) {
        throw "Smoke test gagal: $Exe --version tidak berhasil."
    }

    Write-Step "Selesai. Jalankan 'griphub' dari terminal baru."
}
catch {
    Write-Error $_
    exit 1
}
finally {
    Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}
