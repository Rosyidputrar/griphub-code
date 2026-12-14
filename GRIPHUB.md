# GripHub

GripHub adalah klien terminal (TUI) untuk GripHubRouter. Dokumen ini menjelaskan cara memasang, menjalankan, dan memperbarui GripHub.

## Pasang

Linux / macOS (satu baris):

```sh
curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/griphub-v0/install.sh | sh
```

Windows (PowerShell, satu baris):

```powershell
irm https://raw.githubusercontent.com/Rosyidputrar/griphub-code/griphub-v0/install.ps1 | iex
```

Installer mengunduh arsip rilis, memverifikasi `SHA256SUMS`, lalu memasang binary `griphub`. Linux/macOS memasang ke `~/.local/bin` (tanpa root); Windows memasang ke `%LOCALAPPDATA%\griphub` dan menambahkan direktori itu ke PATH user.

Opsi lain:

```sh
# versi tertentu
curl -fsSL .../install.sh | sh -s -- --version 0.1.0

# direktori lain
GRIPHUB_INSTALL_DIR="$HOME/bin" sh install.sh
```

Jika `~/.local/bin` belum ada di `PATH`, installer akan mencetak baris `export PATH=...` untuk ditambahkan sendiri ke file shell.

## Konfigurasi

Set API key:

```sh
export GRIPHUB_API_KEY="ghr_..."
```

Windows (PowerShell):

```powershell
$env:GRIPHUB_API_KEY = "ghr_..."
# permanen untuk user:
[Environment]::SetEnvironmentVariable('GRIPHUB_API_KEY', 'ghr_...', 'User')
```

Konfigurasi GripHub disimpan di `~/.config/griphub`. Di Windows, direktori konfigurasi mengikuti `%APPDATA%`.

## Jalankan

```sh
griphub
```

## Perbarui

Instal ulang dengan perintah pemasangan yang sama. Installer selalu mengambil rilis terbaru (atau versi yang diminta) dan mengganti binary secara atomik.

## Biaya

Pemakaian GripHubRouter dihitung dalam kredit: **1 kredit = Rp300**.
