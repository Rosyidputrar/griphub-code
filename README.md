# GripHub Code

[![CI](https://github.com/Rosyidputrar/griphub-code/actions/workflows/griphub-ci.yml/badge.svg?branch=griphub-v0)](https://github.com/Rosyidputrar/griphub-code/actions/workflows/griphub-ci.yml)
[![Release](https://img.shields.io/github/v/release/Rosyidputrar/griphub-code?include_prereleases&sort=semver)](https://github.com/Rosyidputrar/griphub-code/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Klien terminal (TUI) untuk **[GripHub Router](https://griphubrouter.web.id)** — satu API key untuk banyak model AI, harga transparan dalam kredit/Rupiah.

`griphub code` adalah fork dari [opencode](https://github.com/anomalyco/opencode) yang diarahkan khusus ke GripHub Router: provider bawaan, katalog model live, saldo kredit di layar, pengalihan model otomatis, dan antarmuka berbahasa Indonesia.

> Proyek ini **tidak berafiliasi** dengan opencode/Anomaly. Kode asal berlisensi MIT; atribusi dipertahankan.

---

## Daftar isi

- [Fitur](#fitur)
- [Persyaratan](#persyaratan)
- [Pasang](#pasang)
- [Mulai cepat](#mulai-cepat)
- [Cara memakai](#cara-memakai)
- [Model & harga](#model--harga)
- [Konfigurasi](#konfigurasi)
- [Saldo, biaya, dan pengalihan](#saldo-biaya-dan-pengalihan)
- [Keamanan](#keamanan)
- [Pembaruan](#pembaruan)
- [Pemecahan masalah](#pemecahan-masalah)
- [Pengembangan](#pengembangan)
- [Rilis](#rilis)
- [Lisensi & atribusi](#lisensi--atribusi)

---

## Fitur

- **Provider GripHub bawaan** — otomatis aktif saat `GRIPHUB_API_KEY` tersedia; tidak perlu edit config provider.
- **Katalog model live** — daftar model, batas konteks/output, dan harga diambil dari `GET /v1/models` serta portal GripHub.
- **Harga Rupiah** — 1 kredit = **Rp300**; harga per juta token dan minimum per request ditampilkan apa adanya.
- **Saldo di Home** — snapshot saldo, tier, dan expiry ditulis plugin ke file lokal dan dibaca TUI.
- **Header sesi satu baris** — `model · effort · konteks` tanpa mengganggu transcript.
- **Pengalihan sehat** — model yang ditandai down diganti model sehat berikutnya dalam rantai fallback.
- **Gate saldo** — request diblokir hanya saat saldo *live* di bawah 0,5 kredit; saldo basi tidak pernah mengunci.
- **Tema brand** — default `griphub` (cyan `#31D3E6`, violet `#7C5CF5`, amber), light & dark.
- **Bahasa Indonesia** — onboarding, status, permission, diff, dan pesan error.
- **Installer dengan checksum** — unduh arsip rilis, verifikasi `SHA256SUMS`, pasang `griphub`.
- **Updater fail-closed** — tidak akan menimpa binary dengan rilis opencode resmi.

---

## Persyaratan

- Linux x64/arm64, macOS x64/arm64, atau Windows x64.
- API key GripHub Router (dashboard → API Keys).
- Terminal yang mendukung warna 256/truecolor (disarankan); TUI tetap jalan di 16 warna.
- Untuk build dari sumber: Bun 1.4.x, dan Git.

---

## Pasang

### Linux / macOS

```sh
curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/griphub-v0/install.sh | sh
```

Installer memasang ke `~/.local/bin/griphub`. Jika direktori itu belum ada di `PATH`, installer mencetak baris `export PATH=...` untuk ditambahkan sendiri.

Versi tertentu:

```sh
curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/griphub-v0/install.sh | sh -s -- --version 0.3.1
```

Direktori lain:

```sh
GRIPHUB_INSTALL_DIR="$HOME/bin" sh install.sh
```

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/Rosyidputrar/griphub-code/griphub-v0/install.ps1 | iex
```

Memasang ke `%LOCALAPPDATA%\griphub` dan menambahkan direktori itu ke `PATH` user (tanpa admin).

### Build dari sumber

```sh
git clone https://github.com/Rosyidputrar/griphub-code.git
cd griphub-code
git checkout griphub-v0
bun install
bun run dev          # menjalankan CLI dari sumber
```

Build binary satu target tanpa web bundle:

```sh
bun run --cwd packages/cli script/build.ts --single --skip-web-ui
# hasil: packages/cli/dist/cli-<target>/bin/opencode
```

---

## Mulai cepat

```sh
export GRIPHUB_API_KEY="sk-..."
griphub
```

Pertama kali:

1. Tempel API key lewat `/connect` (atau set `GRIPHUB_API_KEY`).
2. Pilih model — preset **Seimbang** disarankan (`glm-5.4` untuk kerja, `deepseek-v4.1-flash` untuk tugas cepat).
3. Tulis tugas pertama. Saldo muncul otomatis setelah terhubung.

Cek cepat tanpa TUI:

```sh
griphub models                 # daftar model GripHub yang tersedia
griphub run "Balas satu kata: PONG" --model griphub/deepseek-v4.1-flash
```

---

## Cara memakai

| Aksi | Keybind / perintah |
|---|---|
| Kirim prompt | `enter` |
| Baris baru | `shift+enter` |
| Command palette | `ctrl+p` (label dinamis mengikuti keymap) |
| Ganti agen | `shift+tab` |
| Pindah model | lewat command palette (`<leader>m`) |
| Mode shell | awali prompt dengan `!` |
| Ganti tema | settings/theme picker; default `griphub` |
| Batal / interrupt | `esc` (dua kali untuk menghentikan paksa) |
| Saldo & status | Home menampilkan `● up · saldo Rp… · model · effort` |

Home menampilkan logo GripHub, tagline, status saldo, dan hint onboarding bila belum terhubung. Di terminal 80×24 hint otomatis dipadatkan agar tidak terklip.

---

## Model & harga

Satuan harga: **kredit per 1 juta token**. Konversi: **1 kredit = Rp300**.

| Model | Kredit/M | Rp/M | Minimum/request |
|---|---:|---:|---:|
| `gpt-6-luna` | 0,3 | Rp90 | Rp3 |
| `deepseek-v4.1-flash` | 0,4 | Rp120 | Rp3 |
| `glm-5.3-flash` | 0,7 | Rp210 | Rp30 |
| `glm-5.3` / `kimi-k3` / `qwen-4-max` | 2,5 | Rp750 | Rp30 |
| `glm-5.4` | 4 | Rp1.200 | Rp30 |
| `gpt-6-astra` | 8 | Rp2.400 | Rp3 |
| `gpt-image-2.6-*` | — | — | Rp2.400/gambar |

Catatan:
- Katalog dan harga berubah; `griphub models` dan portal adalah sumber kebenaran.
- **Floor** berlaku: request kecil tetap ditagih minimum (mis. `glm-5.4` = Rp30 walau hanya beberapa token).
- Context panjang mendominasi biaya; model murah (`deepseek-v4.1-flash`) bisa ~10× lebih hemat untuk eksplorasi.

Rantai fallback bawaan:
- Primer: `glm-5.4 → kimi-k3 → glm-5.3 → glm-5.2 → qwen-4-max`
- Cepat: `deepseek-v4.1-flash → glm-5.3-flashx → glm-5.3-flash`

---

## Konfigurasi

### Lingkungan

| Variabel | Fungsi | Default |
|---|---|---|
| `GRIPHUB_API_KEY` | API key GripHub (wajib) | — |
| `GRIPHUB_USD_IDR` | Kurs untuk menampilkan biaya `≈Rp` | `16500` |
| `GRIPHUB_IDR_PER_CREDIT` | Kurs kredit untuk generator katalog | `300` |
| `GRIPHUB_BASE` | Base URL untuk generator katalog | `https://griphubrouter.web.id` |
| `GRIPHUB_UPDATE_FEED` | Opt-in feed pembaruan sendiri | kosong (nonaktif) |

`GRIPHUB_UPDATE_FEED` kosong berarti auto-update **mati**: `griphub upgrade` akan berhenti dengan pesan jelas dan tidak menghubungi situs opencode.

### File & direktori

| Isi | Lokasi |
|---|---|
| Config | `~/.config/griphub/` (Linux), `%APPDATA%` (Windows) |
| Data (session, usage) | `~/.local/share/griphub/` |
| Snapshot saldo | `<data>/usage.json` (mode `0600`, tanpa API key) |
| Cache | `~/.cache/griphub/` |
| State | `~/.local/state/griphub/` |

Config proyek tetap membaca `opencode.json` / `.opencode/` demi kompatibilitas dengan ekosistem.

### Config provider manual (opsional)

Provider biasanya otomatis. Bila ingin mendefinisikan sendiri:

```json
{
  "providers": {
    "griphub": {
      "name": "GripHubRouter",
      "package": "@opencode/ai/providers/openai-compatible",
      "env": ["GRIPHUB_API_KEY"],
      "settings": {
        "baseURL": "https://griphubrouter.web.id/v1",
        "apiKey": "{env:GRIPHUB_API_KEY}"
      },
      "compatibility": {
        "maxTokensField": "max_tokens",
        "reasoningField": "reasoning_content"
      },
      "models": {
        "glm-5.4": { "name": "GLM 5.4" },
        "deepseek-v4.1-flash": { "name": "DeepSeek V4.1 Flash" }
      }
    }
  },
  "model": "griphub/glm-5.4",
  "small_model": "griphub/deepseek-v4.1-flash"
}
```

Generator katalog penuh (semua model + harga):

```sh
GRIPHUB_API_KEY=sk-... bun script/griphub/sync.ts --out opencode.json
```

---

## Saldo, biaya, dan pengalihan

- **Saldo**: plugin membaca `/api/user-usage` dan menulis snapshot ke `usage.json`. TUI menampilkan `saldo Rp…` dari snapshot itu; snapshot terikat hash akun, jadi saldo akun lama tidak tampil setelah ganti key.
- **Gate**: request diblokir hanya jika pembacaan **live** menunjukkan < 0,5 kredit. Pembacaan live yang diketahui tetap berlaku sampai 5 menit saat refresh gagal; setelah itu fail-open. Saldo hasil restore tidak pernah memblokir.
- **Biaya**: footer sesi menampilkan `≈Rp…` (perkiraan dari biaya USD opencode). Nilai paling akurat ada di portal GripHub (`/api/user-usage/requests`), karena opencode tidak menghitung floor dan cache read.
- **Pengalihan**: model yang ditandai down diganti model sehat dalam rantai. Variant/effort dibuang saat pengalihan agar tidak gagal.
- **Kedaluwarsa**: kredit hangus ±30 hari per batch; pantau di dashboard.

---

## Keamanan

- **Penyimpanan key**: API key GripHub disimpan sebagai teks biasa di database SQLite lokal, bukan di keychain OS. File database memakai mode `0600` di POSIX; di Windows izin mengikuti ACL profil pengguna. Jika mesin dipakai bersama, **rotate** key di dashboard GripHub.
- **Snapshot saldo**: `usage.json` tidak memuat API key; isinya hanya saldo, tier, expiry, dan health model; mode `0600`; ditulis atomik (`.tmp` + rename).
- **Redaksi best-effort**: nilai secret dari EnvSecret dan `GRIPHUB_API_KEY` diusahakan disamarkan dari output tool/shell menjadi `[REDACTED:<NAMA>]`. Ini bukan jaminan: prompt injection, perintah yang membaca environment lewat jalur tak terduga, atau agen yang tidak di-sandbox masih dapat membocorkan nilai. Rotasi key bila ada keraguan.
- **Installer**: memverifikasi `SHA256SUMS` sebelum memasang.
- **Pembaruan**: auto-update mati secara default. Feed opt-in (`GRIPHUB_UPDATE_FEED`) hanya menerima paket griphub; tanpa feed, `griphub upgrade` berhenti dan tidak menghubungi situs opencode.
- **Secret scan**: berjalan di CI untuk membantu mencegah key ter-commit, bukan pengganti rotasi.

Jika key pernah dibagikan/dipaste ke tempat tidak aman, **rotate** di dashboard GripHub.

---

## Pembaruan

```sh
# pasang ulang versi terbaru (aman, memverifikasi checksum)
curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/griphub-v0/install.sh | sh

# versi tertentu
GRIPHUB_VERSION=0.3.1 sh install.sh
```

Auto-update belum tersedia untuk publik. Jangan gunakan feed opencode; itu akan memasang produk yang salah.

---

## Pemecahan masalah

| Gejala | Penyebab | Solusi |
|---|---|---|
| `Saldo kurang` / 402 | kredit live < 0,5 | isi saldo di dashboard GripHub |
| `Model unavailable` | model down/out of stock | biarkan pengalihan memilih model sehat, atau pilih model lain |
| Jawaban kosong (`empty_response`) | upstream selesai tanpa output | ulangi; pengalihan akan mencoba model berikutnya |
| `Context penuh` | melebihi batas model | ringkas konteks atau mulai sesi baru |
| Saldo tidak muncul | snapshot belum ditulis | tunggu beberapa detik setelah sesi hidup; cek `<data>/usage.json` |
| `upgrade` menolak | feed pembaruan belum ada | pasang ulang lewat installer |
| Tampilan terklip | terminal terlalu sempit | minimal 80×24; hint otomatis compact |
| Warna aneh | terminal 16 warna | tema tetap jalan; gunakan terminal truecolor untuk hasil terbaik |

Log: `griphub --print-logs` atau direktori log di `~/.local/share/griphub/log`.

---

## Pengembangan

```sh
bun install
bun run check                     # lint + typecheck (35 task)
cd packages/tui && bun test test/design-regression.test.tsx
cd packages/core && bun test test/plugin/provider/griphub-usage.test.ts
cd packages/cli && bun test test/pack.test.ts
```

Build smoke (satu target, tanpa web bundle):

```sh
bun run --cwd packages/cli script/build.ts --single --skip-web-ui
./packages/cli/dist/cli-linux-x64/bin/opencode --version
```

Struktur penting:
- `packages/core/src/plugin/provider/griphub*.ts` — provider, katalog, usage, budget, fallback
- `packages/tui/src/design/**` — token & primitive
- `packages/tui/src/routes/{home,session}/**` — Home, header, composer, permission
- `script/griphub/sync.ts` — generator katalog
- `.github/workflows/griphub-ci.yml` — check, secret scan, test, build smoke
- `.github/workflows/griphub-release.yml` — build 5 target + checksum + GitHub Release

CI berjalan pada push/PR ke `griphub-v0` dan `main`.

Kontribusi: buat branch topik dari `griphub-v0`, jalankan `bun run check`, lalu buka PR ke `griphub-v0`. Detail ada di [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Rilis

Rilis manual (workflow GitHub Actions):

```sh
gh workflow run griphub-release.yml -f version=0.3.1 -f dry_run=false
```

Aset: `griphub-<os>-<arch>.tar.gz` (zip untuk Windows), masing-masing berisi `griphub` + `LICENSE`, plus `SHA256SUMS`.

Rilis terbaru: <https://github.com/Rosyidputrar/griphub-code/releases>

---

## Lisensi & atribusi

- MIT — lihat [LICENSE](LICENSE).
- Fork dari [opencode](https://github.com/anomalyco/opencode); hak cipta asal dipertahankan.
- Nama, logo, dan palet GripHub digunakan untuk klien resmi GripHub Router.
- Bukan produk resmi opencode/Anomaly.

Panduan pemasangan singkat juga tersedia di [GRIPHUB.md](GRIPHUB.md).
