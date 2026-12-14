# Berkontribusi ke griphub code

`griphub code` adalah fork dari opencode (MIT) dan berfokus pada klien TUI untuk **GripHub Router**. Proyek ini tidak berafiliasi dengan opencode/Anomaly. Kontribusi berupa laporan bug, perbaikan, dokumentasi, dan test sangat diterima.

## Branch kerja

- `main` — branch rilis/default. Isinya mencerminkan kode terbaru yang dirilis.
- `griphub-v0` — branch pengembangan aktif. Semua PR masuk ke branch ini.

Buat branch topik dari `griphub-v0` di fork sendiri. Nama branch singkat, maksimal tiga kata dengan tanda hubung, tanpa prefix tipe seperti `feat/` atau `fix/` (contoh: `fix-scroll-state`).

## Alur pull request

1. Fork `Rosyidputrar/griphub-code`, lalu buat branch topik dari `griphub-v0`.
2. Jalankan `bun install` dari root repo (versi Bun mengikuti field `packageManager` di `package.json`).
3. Jalankan `bun run check` untuk lint dan typecheck.
4. Jalankan test griphub yang relevan dengan perubahan (lihat bagian [Menjalankan pemeriksaan](#menjalankan-pemeriksaan)).
5. Buka PR ke `griphub-v0` dan isi template PR. Jelaskan masalah, perubahan, dan cara memverifikasinya secara singkat.

Jaga PR tetap kecil dan fokus pada satu perubahan logis. Untuk perubahan UI, sertakan screenshot atau rekaman sebelum/sesudah bila memungkinkan. Gunakan judul bergaya conventional commit: `type(scope): summary` dengan tipe `feat`, `fix`, `docs`, `chore`, `refactor`, atau `test`.

## Aturan

- **Jangan commit API key, token, atau credential** dalam bentuk apa pun. Secret yang sudah terlanjur masuk riwayat harus dianggap bocor dan di-rotate.
- **Jangan hapus atribusi lisensi.** LICENSE dan catatan hak cipta opencode harus tetap ada.
- **UI berbahasa Indonesia** dengan istilah teknis tetap dalam bahasa Inggris (misalnya "session", "provider", "token", "stream").
- **Jangan menambah dependency tanpa alasan jelas.** Jelaskan kebutuhan dan alternatif yang sudah dipertimbangkan di deskripsi PR.
- Jangan menyertakan perubahan yang tidak terkait dalam PR yang sama.

## Menjalankan pemeriksaan

Pemeriksaan kanonik dari root repo:

```bash
bun install
bun run check
```

Test dijalankan dari direktori package masing-masing, bukan dari root repo. Test griphub yang berjalan di CI `griphub-ci.yml`:

```bash
# packages/core
bun test test/plugin/provider/griphub-budget.test.ts test/plugin/provider/griphub-chain.test.ts
bun test test/plugin/provider/griphub-usage.test.ts test/plugin/provider/griphub-price.test.ts test/plugin/provider/griphub-health.test.ts
bun test test/env-secret.test.ts

# packages/tui
bun test test/griphub-usage.test.tsx test/model-options-price.test.tsx test/design-regression.test.tsx test/session-header.test.tsx
bun test test/component/raster-logo.test.tsx

# packages/cli
bun test test/pack.test.ts
```

Build smoke untuk memastikan CLI tetap bisa dibangun (satu target, tanpa web bundle):

```bash
bun run --cwd packages/cli script/build.ts --single --skip-web-ui
./packages/cli/dist/cli-linux-x64/bin/opencode --version
```

Perubahan pada provider atau plugin GripHub umumnya berada di `packages/core/src/plugin/provider/griphub*.ts`. Perubahan perilaku provider sebaiknya disertai test di `packages/core/test/plugin/provider/`.

## Issues

Gunakan template issue yang tersedia (bug report atau feature request); issue kosong tidak diaktifkan. Pertanyaan dukungan dan cara pakai juga lewat [Issues](https://github.com/Rosyidputrar/griphub-code/issues), bukan kanal eksternal.

Maintainer meninjau kontribusi secara best effort. Tidak ada jaminan waktu respons atau penerimaan; PR yang tidak sesuai aturan di atas dapat ditutup tanpa review mendalam.
