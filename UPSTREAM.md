# Sync upstream & keberlanjutan

Dokumen ini menjelaskan hubungan `griphub code` dengan upstream opencode, cara menyinkronkan
perubahan, area yang rawan konflik, dan risiko keberlanjutan proyek. Dokumen ini sengaja jujur:
fork ini kecil, dan tidak semua hal bisa dijamin.

## Titik fork

| Item | Nilai |
|---|---|
| Fork point | `e623b99c11` — opencode, 2026-12-13 |
| Upstream | <https://github.com/anomalyco/opencode> |
| Remote `origin` | <https://github.com/Rosyidputrar/griphub-code> |
| Branch kerja | `griphub-v0` |
| Branch rilis | `main` |
| Lisensi | MIT, atribusi opencode dipertahankan |

Jumlah commit GripHub di atas titik fork terus bertambah; lihat `git log --oneline e623b99c11..HEAD`
untuk angka terbaru. Remote `upstream` tidak terpasang otomatis:

```sh
git remote add upstream https://github.com/anomalyco/opencode.git
git fetch upstream
```

Tag upstream opencode memakai namespace `v0.x` yang sama dengan tag rilis fork, sehingga tag saja
tidak cukup untuk mengidentifikasi sumber. Gunakan commit SHA atau aset rilis.

## Strategi sync

1. **Ambil upstream lebih dulu.** `git fetch upstream` lalu bandingkan `upstream/main` dengan
   `origin/griphub-v0` (`git log --oneline origin/griphub-v0..upstream/main`).
2. **Branch topik dari fork, bukan dari upstream.** Buat branch dari `origin/griphub-v0`, lalu
   masukkan upstream ke branch itu. Ini menjaga `griphub-v0` tetap bisa diuji sebelum digabung.
3. **Rebase untuk perubahan kecil, merge untuk perubahan besar.** Rebase commit GripHub di atas
   upstream bila konfliknya sedikit dan riwayat linier diinginkan. Untuk lompatan upstream yang
   besar atau berisiko, merge commit lebih aman karena riwayat fork tidak ditulis ulang.
4. **Pertahankan lapisan plugin GripHub.** Logika provider, katalog, health, budget, dan snapshot
   berada di `packages/core/src/plugin/provider/griphub*.ts`. Jangan memindahkannya ke file upstream
   atau mencampurnya dengan perubahan rebrand; upstream jarang menyentuh file ini, dan memisahkannya
   membuat konflik lebih mudah diselesaikan.
5. **Minimalkan diff TUI.** Perubahan tema, copy, dialog, dan footer adalah sumber konflik terbesar.
   Usahakan setiap perubahan TUI kecil dan berdiri sendiri, bukan menulis ulang file besar.
6. **Selesaikan konflik dengan verifikasi, bukan tebakan.** Setelah setiap konflik yang tidak
   sepele, jalankan:

   ```sh
   bun install
   bun run check
   (cd packages/core && bun test test/plugin/provider)
   bun run --cwd packages/cli script/build.ts --single --skip-web-ui
   ./packages/cli/dist/cli-linux-x64/bin/opencode --version
   ```

   Build smoke memastikan alias `griphub`, packaging, dan jalur updater/uninstall masih utuh.
7. **Gabung setelah hijau.** Merge ke `griphub-v0`, lalu promosikan perubahan yang sudah stabil ke
   `main` untuk rilis. Jangan merilis langsung dari branch topik.

### Hotspot konflik

| Area | Kenapa rawan | Sikap |
|---|---|---|
| `packages/tui/**` | Rebrand menyentuh banyak file: tema, copy, dialog, footer, header sesi, test visual | Perubahan kecil per file; jangan menulis ulang file besar hanya untuk rebrand |
| `packages/cli/**` | Alias binary `griphub`, updater, uninstall, packaging, dan build target | Verifikasi build smoke setiap sync; jangan biarkan updater kembali ke feed opencode |
| `.github/workflows/**` | CI dan rilis fork bisa tertimpa workflow upstream; tag `v0.x` bertabrakan | Review diff workflow manual; pertahankan secret scan dan checksum fork |
| `package.json` / `bun.lock` | Dependensi dan skrip root | Regenerasi lockfile, jangan merge manual potongan lock |
| `script/griphub/**` | Generator katalog milik fork | Perlakukan sebagai alat bantu, bukan kode inti |

## Bus factor

- **Maintainer tunggal saat ini.** Review, rilis, dan akses CI dipegang satu orang. Tidak ada SLA;
  tanggapan atas issue atau PR bersifat best effort dan bisa lambat.
- **Tidak ada jaminan patch.** Laporan bug tetap diterima, tetapi perbaikan bergantung pada waktu
  maintainer atau kontributor yang mengirim patch.
- **Mitigasi yang disarankan:** mirror repo (GitHub fork atau mirror Git), simpan clone lokal, unduh
  dan arsipkan aset rilis beserta `SHA256SUMS`, dan dokumentasikan akses CI/secret. Idealnya ada
  maintainer kedua dengan akses repo, CI, dan rilis.
- **Kontribusi:** kirim PR kecil dengan satu perubahan logis, sertakan test bila menyentuh provider
  atau TUI, dan targetkan `griphub-v0`. Detail ada di [CONTRIBUTING.md](CONTRIBUTING.md).

## `script/griphub/sync.ts` bukan sumber kebenaran

`script/griphub/sync.ts` adalah generator sekali pakai untuk menulis config provider. Keluarannya
bisa usang dan tidak boleh dianggap katalog kanonik. Sumber kebenaran katalog dan saldo adalah
plugin GripHub yang membaca endpoint portal saat runtime:

- `GET /v1/models` dan endpoint status/stock — daftar model, health, harga
- `GET /api/user-usage` — saldo, tier, `creditExpiresAt`, diskon loyalitas

Bila harga atau model berubah, percaya portal dan `griphub models`, bukan file config hasil sync.

## Lihat juga

- [README.md](README.md) — pemasangan, pemakaian, dan batasan klien
- [CREDITS.md](CREDITS.md) — syarat kredit dan sumber kebenaran saldo
- [CHANGELOG.md](CHANGELOG.md) — riwayat perubahan fork
