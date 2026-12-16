# Installer GripHub untuk Windows x64.
#
# Pakai cepat (PowerShell):
#   irm https://raw.githubusercontent.com/Rosyidputrar/griphub-code/v0.3.8/install.ps1 | iex
#
# Override lewat env:
#   GRIPHUB_VERSION      versi rilis tanpa awalan "v" (kosong = latest)
#   GRIPHUB_BASE_URL     basis URL rilis (wajib https://; HTTP hanya untuk localhost)
#   GRIPHUB_VERIFY_ATTESTATION  1 = verifikasi atestasi arsip dengan `gh` 2.49+ (bila ada)
#
# Tidak perlu admin: binary dipasang ke %LOCALAPPDATA%\griphub dan PATH user.

param(
    [string]$Version = $env:GRIPHUB_VERSION
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Write-Step($Message) { Write-Host $Message }

function Resolve-Version($Value) {
    $Normalized = if ($Value -match '^[vV]') { $Value.Substring(1) } else { $Value }
    if ($Normalized -notmatch '^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$') {
        throw "Versi tidak valid: '$Value'. Gunakan format seperti 1.2.3 atau v1.2.3."
    }
    return $Normalized
}

function Invoke-Download($Uri, $OutFile) {
    $Attempts = 3
    for ($Attempt = 1; $Attempt -le $Attempts; $Attempt++) {
        try {
            # Arsip ±110 MB: beri waktu 5 menit per percobaan.
            Invoke-WebRequest -UseBasicParsing -Uri $Uri -OutFile $OutFile -TimeoutSec 300
            return
        }
        catch {
            if ($Attempt -eq $Attempts) {
                throw "Gagal mengunduh $Uri setelah $Attempts percobaan: $($_.Exception.Message)"
            }
            Write-Step "Unduhan gagal (percobaan $Attempt/$Attempts), mengulang dalam 2 detik ..."
            Start-Sleep -Seconds 2
        }
    }
}

function Add-PathEntry($UserPath, $Entry) {
    $Parts = @()
    if ($UserPath) { $Parts = $UserPath -split ';' | Where-Object { $_ } }
    if ($Parts -contains $Entry) { return $UserPath }
    return (@($Parts) + $Entry) -join ';'
}

function Install-Binary($StagedPath, $TargetDir) {
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

    $Target = Join-Path $TargetDir 'griphub.exe'
    $Backup = $Target + '.bak'
    $HadPrevious = Test-Path $Target

    # Salin (bukan pindahkan) binary lama ke backup; file lama tetap utuh sampai swap berhasil.
    if ($HadPrevious) {
        Copy-Item -Path $Target -Destination $Backup -Force
    }

    try {
        Copy-Item -Path $StagedPath -Destination $Target -Force
        & $Target --version
        if ($LASTEXITCODE -ne 0) {
            throw "Smoke test final gagal: $Target --version tidak berhasil."
        }
    }
    catch {
        if ($HadPrevious) {
            Copy-Item -Path $Backup -Destination $Target -Force
        } else {
            Remove-Item -Path $Target -Force -ErrorAction SilentlyContinue
        }
        throw
    }

    if ($HadPrevious) {
        Remove-Item -Path $Backup -Force -ErrorAction SilentlyContinue
    }

    return $Target
}

if (-not [Environment]::Is64BitOperatingSystem) {
    throw "GripHub hanya tersedia untuk Windows x64."
}

if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
    throw "Belum ada build Windows ARM64 untuk GripHub; gunakan Windows x64 atau build dari sumber."
}

if ($env:PROCESSOR_ARCHITECTURE -and $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
    throw "Arsitektur tidak didukung: $env:PROCESSOR_ARCHITECTURE (butuh x64)."
}

$BaseUrl = if ($env:GRIPHUB_BASE_URL) { $env:GRIPHUB_BASE_URL } else {
    'https://github.com/Rosyidputrar/griphub-code/releases'
}
$BaseUrl = $BaseUrl.TrimEnd('/')

# Tolak basis URL tidak aman sebelum ada unduhan. HTTP hanya untuk loopback
# agar pengujian lokal tetap mungkin; host lain wajib https://.
if ($BaseUrl -notmatch '^https://[^/]+' -and
    $BaseUrl -notmatch '^http://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?(/|\?|#|$)') {
    throw "GRIPHUB_BASE_URL harus https:// (HTTP hanya untuk localhost, 127.0.0.1, atau [::1]): $BaseUrl"
}

$InstallDir = Join-Path $env:LOCALAPPDATA 'griphub'
$Asset = 'griphub-windows-x64.zip'

if ($Version) {
    $Version = Resolve-Version $Version
    $ReleaseUrl = "$BaseUrl/download/v$Version"
} else {
    $ReleaseUrl = "$BaseUrl/latest/download"
}

$ArchiveUrl = "$ReleaseUrl/$Asset"
$SumsUrl = "$ReleaseUrl/SHA256SUMS"

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("griphub-install-" + [Guid]::NewGuid().ToString('N'))
$StagingDir = Join-Path $TempDir 'staging'
New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

try {
    $ArchivePath = Join-Path $TempDir $Asset
    $SumsPath = Join-Path $TempDir 'SHA256SUMS'

    Write-Step "Mengunduh $Asset ..."
    Invoke-Download -Uri $ArchiveUrl -OutFile $ArchivePath
    Invoke-Download -Uri $SumsUrl -OutFile $SumsPath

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

    # Verifikasi atestasi provenance opsional; `gh` bukan dependency wajib.
    if ($env:GRIPHUB_VERIFY_ATTESTATION -eq '1') {
        $gh = Get-Command gh -ErrorAction SilentlyContinue
        if ($gh) {
            & $gh.Source attestation verify --help *> $null
            if ($LASTEXITCODE -ne 0) {
                Write-Step "gh terlalu lama/tidak mendukung attestation; verifikasi dilewati."
            }
            else {
                Write-Step "Memverifikasi atestasi provenance ..."
                & $gh.Source attestation verify $ArchivePath --repo Rosyidputrar/griphub-code
                if ($LASTEXITCODE -ne 0) {
                    throw "Verifikasi atestasi gagal untuk $Asset. Instalasi dibatalkan."
                }
                Write-Step "Atestasi OK."
            }
        }
        else {
            Write-Step "GRIPHUB_VERIFY_ATTESTATION=1, tetapi 'gh' tidak ditemukan; verifikasi atestasi dilewati."
        }
    }

    # Ekstrak ke staging supaya instalasi lama tidak tersentuh bila arsip rusak.
    Write-Step "Mengekstrak ke staging ..."
    Expand-Archive -Path $ArchivePath -DestinationPath $StagingDir -Force

    $StagedExe = Join-Path $StagingDir 'griphub.exe'
    if (-not (Test-Path $StagedExe)) {
        throw "Arsip tidak berisi griphub.exe."
    }

    & $StagedExe --version
    if ($LASTEXITCODE -ne 0) {
        throw "Smoke test gagal: griphub.exe --version tidak berhasil."
    }

    if (Get-Process -Name griphub -ErrorAction SilentlyContinue) {
        throw "griphub sedang berjalan. Tutup griphub lalu jalankan ulang installer ini."
    }

    Write-Step "Memasang ke $InstallDir ..."
    $Exe = Install-Binary $StagedExe $InstallDir

    # PATH user baru diubah setelah binary terpasang dan lolos smoke test final.
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $newPath = Add-PathEntry $userPath $InstallDir
    if ($newPath -ne $userPath) {
        [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
        Write-Step "Menambahkan $InstallDir ke PATH user. Buka terminal baru agar berlaku."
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
