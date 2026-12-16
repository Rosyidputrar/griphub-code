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
- [Dokumen terkait](#dokumen-terkait)
- [Lisensi & atribusi](#lisensi--atribusi)

---

## Fitur

- **Provider GripHub bawaan** — otomatis aktif saat `GRIPHUB_API_KEY` tersedia; tidak perlu edit config provider.
- **Katalog model live** — daftar model, batas konteks/output, dan harga diambil dari `GET /v1/models` serta portal GripHub.
- **Harga Rupiah** — 1 kredit = **Rp300**; harga per juta token dan minimum per request ditampilkan apa adanya.
- **Saldo di Home** — snapshot saldo dan expiry ditulis plugin ke file lokal dan dibaca TUI.
- **Header sesi satu baris** — `model · effort · konteks` tanpa mengganggu transcript.
- **Pengalihan sehat** — sebelum request, model yang ditandai down diganti model sehat berikutnya dalam rantai fallback.
- **Gate saldo** — request diblokir hanya saat saldo *live* di bawah floor model yang diminta (katalog saat ini berkisar 0,01–0,15 kredit). Saldo hasil restore dan pembacaan gagal tidak mengunci.
- **Tema brand** — default `griphub` (cyan `#31D3E6`, violet `#7C5CF5`, amber), light & dark.
- **Bahasa Indonesia** — onboarding, status, permission, diff, dan pesan error.
- **Installer dengan checksum** — unduh arsip rilis, verifikasi `SHA256SUMS`, pasang `griphub`.
- **Updater fail-closed** — tidak akan menimpa binary dengan rilis opencode resmi.

---

## Persyaratan

- Linux x64/arm64, macOS x64/arm64, atau Windows x64.
- API key GripHub Router (dashboard → API Keys).
- Terminal yang mendukung truecolor (disarankan) atau 256 warna. Pada terminal 16 warna sebagian aksen bisa hilang; TUI tetap berjalan.
- Untuk build dari sumber: Bun 1.4.x, dan Git.

---

## Pasang

### Linux / macOS

```sh
curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/v0.3.7/install.sh | sh
```

Installer memasang ke `~/.local/bin/griphub`. Jika direktori itu belum ada di `PATH`, installer mencetak baris `export PATH=...` untuk ditambahkan sendiri.

Versi tertentu:

```sh
curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/v0.3.7/install.sh | sh -s -- --version 0.3.7
```

Direktori lain:

```sh
GRIPHUB_INSTALL_DIR="$HOME/bin" sh install.sh
```

### Pin versi dan verifikasi

Perintah `curl`/`irm` di atas mengambil skrip installer dari tag rilis `v0.3.7`, bukan branch, sehingga isinya dapat direproduksi. Tag itu tidak dipindahkan; untuk versi berikutnya ganti angka tag pada URL.

- Tentukan versi arsip saat memasang: `| sh -s -- --version 0.3.7` atau set `GRIPHUB_VERSION=0.3.7`.
- Tanpa `--version`/`GRIPHUB_VERSION`, installer tetap mengunduh arsip `latest` meskipun skripnya diambil dari URL tag.
- Installer memverifikasi `SHA256SUMS` sebelum memasang.
- `GRIPHUB_BASE_URL` wajib `https://`; HTTP hanya diterima untuk `localhost`, `127.0.0.1`, atau `[::1]` (pengembangan lokal).
- Atestasi provenance diverifikasi bila `GRIPHUB_VERIFY_ATTESTATION=1` dan `gh` 2.49+ tersedia; tanpa `gh` atau dengan `gh` lama, langkah ini dilewati.

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/Rosyidputrar/griphub-code/v0.3.7/install.ps1 | iex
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
2. Pilih model — *saran konfigurasi* **Seimbang**: `glm-5.4` untuk kerja, `deepseek-v4.1-flash` untuk tugas cepat. Keduanya dipilih manual dan bukan fitur bawaan.
3. Tulis tugas pertama. Saldo muncul otomatis setelah terhubung.

Cek cepat tanpa TUI:

```sh
griphub models                 # butuh koneksi GripHub; tanpa key menampilkan model bawaan OpenCode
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
- **Gate**: request diblokir hanya jika pembacaan **live** menunjukkan saldo di bawah **floor model yang diminta** (katalog saat ini 0,01–0,15 kredit; batas bawah bersama 0,01). Pembacaan live terakhir tetap berlaku maksimal 5 menit saat refresh gagal; setelah itu fail-open. Saldo hasil restore fail-open dan tidak pernah memblokir.
- **Biaya**: footer sesi menampilkan `≈Rp…` — estimasi dari tarif kredit model × token yang dilaporkan (input, output, reasoning, cache read/write) × kurs `GRIPHUB_USD_IDR`. Cache kini ditagih penuh, bukan gratis. Angka ini tetap perkiraan: floor per request tidak bisa direpresentasikan per token, dan diskon loyalitas (`discountRate`) tidak masuk footer. Tagihan final ada di portal (`/api/user-usage/requests`).
- **Pengalihan**: hanya **sebelum request**, bila health katalog menandai model yang diminta down. Plugin memilih model sehat pertama dalam rantai fallback, membuang variant/effort, dan header menampilkan `model → fallback` (toast sekali per sesi per model tujuan). Tugas utilitas (judul, kompaksi, generate) tidak dialihkan. `empty_response` atau error lain tidak memicu pengalihan.
- **Kedaluwarsa**: kredit mengikuti masa berlaku batch di dashboard/portal — umumnya 30–45 hari per batch (bronze 30, silver 35, gold/platinum 40, diamond 45) dan dapat berubah. Cek dashboard sebelum top up.

### Kredit

- Kredit dibeli atau diberikan lewat portal GripHub; klien ini **tidak menjual kredit**.
- Masa berlaku dihitung per batch (umumnya 30–45 hari) dan mengikuti dashboard/portal.
- Harga model dan kurs kredit dapat berubah; cek dashboard sebelum top up.
- Refund, bonus, dan kebijakan lain mengikuti ketentuan GripHub Router; hubungi dukungan portal. Dokumen ini tidak menetapkan kebijakan refund.
- Klien tidak menyimpan saldo sebagai sumber kebenaran: angka di TUI adalah snapshot/cache lokal, portal adalah sumber final.

Detail: [CREDITS.md](CREDITS.md).

---

## Keamanan

- **Penyimpanan key**: API key GripHub disimpan sebagai teks biasa di database SQLite lokal, bukan di keychain OS. File database memakai mode `0600` di POSIX; di Windows izin mengikuti ACL profil pengguna. Jika mesin dipakai bersama, **rotate** key di dashboard GripHub.
- **Snapshot saldo**: `usage.json` tidak memuat API key; isinya hanya saldo, expiry, dan health model; mode `0600`; ditulis atomik (`.tmp` + rename).
- **Redaksi best-effort**: nilai secret dari EnvSecret dan `GRIPHUB_API_KEY` diusahakan disamarkan dari output tool/shell menjadi `[REDACTED:<NAMA>]`. Ini bukan jaminan: prompt injection, perintah yang membaca environment lewat jalur tak terduga, atau agen yang tidak di-sandbox masih dapat membocorkan nilai. Rotasi key bila ada keraguan.
- **Installer**: memverifikasi `SHA256SUMS` sebelum memasang; set `GRIPHUB_VERIFY_ATTESTATION=1` untuk juga memverifikasi atestasi provenance dengan `gh` 2.49+ (subcommand `attestation`). Tanpa `gh` atau dengan `gh` lama, langkah ini dilewati dengan peringatan dan instalasi tetap berjalan.
- **Pembaruan**: auto-update mati secara default. Feed opt-in (`GRIPHUB_UPDATE_FEED`) hanya menerima paket griphub; tanpa feed, `griphub upgrade` berhenti dan tidak menghubungi situs opencode.
- **Secret scan**: berjalan di CI untuk membantu mencegah key ter-commit, bukan pengganti rotasi.

Jika key pernah dibagikan/dipaste ke tempat tidak aman, **rotate** di dashboard GripHub.

---

## Pembaruan

```sh
# pasang ulang versi terbaru (aman, memverifikasi checksum)
curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/v0.3.7/install.sh | sh

# versi tertentu
GRIPHUB_VERSION=0.3.7 sh install.sh
```

Auto-update belum tersedia untuk publik. Jangan gunakan feed opencode; itu akan memasang produk yang salah.

---

## Pemecahan masalah

| Gejala | Penyebab | Solusi |
|---|---|---|
| `Saldo kurang` / 402 | kredit live di bawah floor model yang diminta | isi saldo di dashboard GripHub; saldo hasil restore tidak memblokir |
| `Model unavailable` | model down/out of stock | biarkan pengalihan memilih model sehat sebelum request, atau pilih model lain |
| Jawaban kosong (`empty_response`) | upstream selesai tanpa output | ulangi atau ganti model; pengalihan otomatis tidak menangani kasus ini (hanya model down sebelum request) |
| `Context penuh` | melebihi batas model | ringkas konteks atau mulai sesi baru |
| Saldo tidak muncul | snapshot belum ditulis | tunggu beberapa detik setelah sesi hidup; cek `<data>/usage.json` |
| `upgrade` menolak | feed pembaruan belum ada | pasang ulang lewat installer |
| Tampilan terklip | terminal terlalu sempit | minimal 80×24; hint otomatis compact |
| Warna aneh | terminal 16 warna | sebagian aksen hilang; gunakan terminal truecolor/256 warna |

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
gh workflow run griphub-release.yml -f version=0.3.7 -f dry_run=false
```

Aset: `griphub-<os>-<arch>.tar.gz` (zip untuk Windows), masing-masing berisi `griphub` + `LICENSE`, plus `SHA256SUMS`.

Rilis terbaru: <https://github.com/Rosyidputrar/griphub-code/releases>

---

## Dokumen terkait

- [UPSTREAM.md](UPSTREAM.md) — titik fork, strategi sync upstream, hotspot konflik, dan bus factor.
- [CREDITS.md](CREDITS.md) — syarat kredit, masa berlaku, dan sumber kebenaran saldo.
- [CHANGELOG.md](CHANGELOG.md) — riwayat perubahan GripHub.
- [GRIPHUB.md](GRIPHUB.md) — panduan pemasangan singkat.

---

## Lisensi & atribusi

- MIT — lihat [LICENSE](LICENSE).
- Fork dari [opencode](https://github.com/anomalyco/opencode); hak cipta asal dipertahankan.
- Nama, logo, dan palet GripHub digunakan untuk klien resmi GripHub Router.
- Bukan produk resmi opencode/Anomaly.
