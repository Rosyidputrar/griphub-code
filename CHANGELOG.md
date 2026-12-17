# Changelog GripHub Code

GripHub Code adalah fork [opencode](https://github.com/anomalyco/opencode) yang diarahkan ke
GripHub Router. Kode asal berlisensi MIT; atribusi dan lisensi dipertahankan. Catatan di bawah
hanya mencakup perubahan GripHub, bukan seluruh riwayat upstream opencode.

Nomor versi mengikuti tag `vX.Y.Z` pada repo ini. Arsip rilis, checksum, dan atestasi provenance
tersedia di [Releases](https://github.com/Rosyidputrar/griphub-code/releases).

## 0.1.0 — 2026-12-14

Rilis pertama: fork dapat dibangun, dipasang, dan dijalankan sebagai `griphub`.

- Menambahkan alias binary `griphub` pada paket CLI utama.
- Menambahkan workflow CI GripHub yang fokus pada typecheck, test provider, secret scan, dan build smoke.
- Menulis output shell di bawah cache GripHub, bukan direktori upstream.
- Menambahkan salinan bahasa Indonesia awal dan alur onboarding.
- Menambahkan installer Linux/macOS (`install.sh`) dan Windows (`install.ps1`) beserta panduan pasang.
- Menambahkan workflow rilis yang membangun arsip `griphub-<target>` untuk lima target.

## 0.2.0 — 2026-12-14

Home dan sesi didesain ulang, dengan saldo serta pemakaian terlihat di terminal.

- Menambahkan secret scan pada CI dan menghindari positif palsu pada berkas contoh.
- Menambahkan design spike, design token, dan primitif TUI untuk Home dan sesi.
- Memigrasikan Home ke varian desain baru.
- Menulis snapshot pemakaian dari plugin dan menampilkan saldo GripHub di Home.
- Saldo yang basi tidak lagi mengunci request.
- Menambahkan header sesi satu baris dan hint onboarding di Home.
- Membuat lebar dialog responsif dan menambahkan test regresi visual.
- Membulatkan jumlah token di atas 1000k agar tetap terbaca.
- Memisahkan cache pemakaian per akun.

## 0.3.0 — 2026-12-14

Terjemahan Indonesia menjangkau hampir seluruh permukaan TUI.

- Menerjemahkan status composer, status lain, dialog worktree dan gambar, serta footer prompt.
- Menerjemahkan label grup transcript, kata kerja status tool, dan label web search.
- Menerjemahkan dialog mini write/skill, label diff, dan dialog permission.
- Memakai spacing token untuk baris transcript dan composer.
- Menyeragamkan glyph kegagalan.
- Gate saldo memakai saldo live terbaru, bukan snapshot lama.
- Memperbaiki konteks header sesi dan salinan yang tidak akurat.

## 0.3.1 — 2026-12-14

Tema brand menjadi default dan biaya ditampilkan dalam Rupiah.

- Menambahkan tema `griphub` sebagai tema default (light dan dark).
- Rebrand chrome terminal: header, footer, dan aksen mengikuti warna brand.
- Menjaga Home tetap terbaca pada terminal 80x24 serta hint dan dialog tetap terbaca.
- Memakai peran warna brand untuk status dan uang.
- Memakai perintah `griphub` dan menampilkan biaya dalam Rupiah.

## 0.3.9 — 2026-12-17

Perbaikan sisa review billing/TUI.

- **Atribusi aman**: bila lebih dari satu pending cocok (model/waktu/token), request tidak diatribusikan; sesi tetap estimasi, tidak menebak.
- **Restart**: pending billing disimpan di snapshot (maks 20, TTL 10 menit, keyHash) dan dipulihkan; invoice setelah restart tetap masuk dan `exact` bisa pulih.
- **Memori**: sesi dibatasi 200 di memori; `missed`/attribution/pending lama ikut dipangkas.
- **Retry/Reservasi**: poll billing menghormati `Retry-After` 429/5xx (cap 5 menit); `reserved/available` dipublish ter-throttle saat reservasi berubah.
- **Bahasa**: sisa copy Inggris di sesi, toast, `/connect`, form, error/crash, MCP, dan model picker diterjemahkan; `Reasoning`→`Penalaran`, `Free`→`Gratis`.
- **Test**: picker kosong/aktif, angka `/usage`/auth/reserved, notice 402 lintas provider, epilog light/dark, dan layout 40 kolom kini mengunci baris/angka, bukan hanya judul.

## 0.3.8 — 2026-12-16

Perbaikan dari tiga review independen (core, TUI, rilis).

- **Critical reservasi**: reservasi floor dibuat di awal `http.request`, sebelum gate; TTL 10 menit, idempoten, `stepID` attach, dan pelepasan hanya milik gate/step yang cocok. Burst subagent paralel tidak lagi lolos dengan saldo yang sama.
- **Redaksi**: key `/connect` yang dihapus/dirotasi tetap diredaksi selama proses; perubahan value credential memicu rebuild cache.
- **Picker**: free OpenCode hanya disembunyikan bila GripHub terhubung; model aktif tetap terlihat; empty state punya aksi `/connect`; setelah connect, picker menampilkan status katalog + `Coba lagi`, bukan “Tidak ada item”.
- **Billing konsisten**: angka `kr/sisa` hanya untuk sesi GripHub; `available` net reservasi dipakai di Home/footer/notice/`/usage`; status auth/network tidak lagi tampil sebagai saldo live; notice 402 memakai saldo terakhir/umur.
- **Epilog**: mode terang memakai banner light dan label `Sesi`/`Lanjutkan`/`Jalankan`.
- **Expiry**: toast “sudah hangus” terpisah dari H-3; `(lewat)` tetap terlihat di 40 kolom.
- **Rilis/CI**: header installer v0.3.8; `GRIPHUB_BASE_URL` wajib https (loopback dikecualikan); secret scan menangkap `sk-proj-…`, `xoxb-…`, `gho_/ghs_/ghu_`, `gph_`; CI menjalankan 402 notice, portal error, free-model, usage-limits, billing/catalog/retry; komentar attestation v4.2.2; README `tier` dihapus dan `griphub models` diperjelas.

## 0.3.7 — 2026-12-16

Sepuluh temuan Medium yang paling terasa.

- **Reservasi saldo**: setiap step GripHub memesan floor-nya; step paralel tidak lagi lolos gate dengan saldo yang sama. Snapshot menampilkan `reserved`/`available`.
- **Status portal**: `auth`/`network`/`cloudflare`/`timeout` dibedakan; Home menampilkan `key ditolak — /connect`, `portal tidak terjangkau`, atau `portal memblokir permintaan` alih-alih loading tanpa akhir.
- **Redaksi**: key `/connect` dari credential DB ikut diredaksi, termasuk key lama.
- **402/saldo**: error 402 kini menampilkan sisa kredit, floor model, aksi `/usage`, `/models`, dan tautan top-up portal.
- **Picker**: badge `down`, `diskon X%`, `vision`, `tools`, `image`; pencarian kapabilitas (`vision`, `gambar`, `murah`, `gratis`).
- **Akun**: grup `Akun tersimpan` vs `Dari environment`, status `aktif`/`ganti akun`/`env`, aksi keluar yang jelas; key penuh tidak ditampilkan.
- **Copy sesi**: upsell OpenCode Go dihapus; `Berpikir`/`Selesai berpikir`/`Mencoba lagi`; palette, `/help`, session list, dan agent picker berbahasa Indonesia.
- **Kredit**: expiry (`hangus 19 Des`) + diskon di Home/`/usage`, peringatan H-7/H-3 sekali per tanggal, umur saldo (`8 dtk lalu`), dan status error di `/usage`.

## 0.3.6 — 2026-12-15

Billing live, tampilan kredit, dan koneksi GripHub.

- **Billing live**: plugin memantau `/api/user-usage/requests` tiap 5 detik dan saldo tiap 30 detik; total kredit sesi, floor (`creditsCharged == floor.minimum`), sisa saldo, serta 20 request terakhir ditulis ke snapshot dan ditampilkan di footer, Home, dan `/usage`.
- **Banner**: Home dan epilogue memakai wordmark **GripHub Router** yang diberikan pengguna; mode terang mendapat palet kontras AA.
- **Home**: status `belum terhubung` / `memeriksa GripHub…` / `memuat saldo…` / `saldo …` / `saldo terakhir …`; onboarding mengikuti kredensial, bukan katalog; placeholder mengarah ke `/connect` saat belum terhubung.
- **Footer sesi**: `sesi 0,12 kr · terakhir 0,1 kr (floor) · sisa 45,44 kr`; estimasi ditandai `≈`, saldo basi ditandai `(basi)`.
- **`/connect`**: GripHub paling atas, key di-trim/ditolak bila kosong, busy/double-submit dicegah, tautan Dashboard API Keys, picker setelah connect terfilter GripHub, dan logout langsung menyegarkan provider/model.
- **`/usage`**: untuk pengguna GripHub menampilkan saldo, expiry, diskon, sesi ini, 20 request terakhir, dan tautan dashboard — bukan ajakan OpenCode Console.
- **Model**: model gratis OpenCode disembunyikan dari picker dan tidak lagi menjadi default bila `griphub/*` tersedia; `GRIPHUB_SHOW_FREE_MODELS=1` untuk menampilkan kembali.
- **Katalog**: timeout `/v1/models` tidak lagi mengganti katalog berharga dengan fallback tanpa context/floor; setelah key baru, katalog/saldo di-retry 5 detik lalu 20 detik.

## 0.3.5 — 2026-12-15

Port background server dipilih otomatis.

- Bila port service yang dikonfigurasi (atau port default) sedang dipakai proses lain, `griphub` memilih port bebas berikutnya, menyimpannya ke konfigurasi service, dan mencetak satu baris peringatan.
- Service yang sudah berjalan tidak dipindahkan; hanya jalur managed autostart yang menyesuaikan port.

## 0.3.4 — 2026-12-15

Perbaikan installer untuk verifikasi atestasi opsional.

- `GRIPHUB_VERIFY_ATTESTATION=1` tidak lagi gagal hanya karena `gh` terlalu lama: installer mendeteksi dukungan subcommand `attestation`; bila tidak ada, verifikasi dilewati dengan peringatan. Bila `gh` mendukung dan verifikasi gagal, instalasi tetap dibatalkan.

## 0.3.3 — 2026-12-15

Perbaikan tinjau ulang kedua.

- **Updater**: feed hanya menerima paket Griphub dengan nama persis (`griphub`, `griphub-code`, `@griphub/cli`) dan URL `https`; nilai lain ditolak sebelum deteksi method, tanpa fetch atau spawn.
- **Rilis**: aset diunggah ke draft, diverifikasi, lalu baru dipublikasikan; kegagalan upload menghapus draft, bukan meninggalkan rilis parsial.
- **CI**: setiap file test wajib harus ada (gagal bila hilang), suite provider core penuh dan test sync dijalankan, dan test boot 80x24 punya timeout eksplisit.
- **UX**: kurs Rupiah divalidasi di satu helper (nilai negatif tidak lagi menghasilkan `Rp-…`); `pair`, `service`, ACP, dan help CLI memakai nama `griphub`.
- **Katalog**: `GRIPHUB_BASE` wajib https (http hanya loopback) dan error tidak lagi mencetak body respons.
- **Installer**: perintah di README/GRIPHUB dipin ke tag rilis; `GRIPHUB_VERIFY_ATTESTATION=1` memverifikasi provenance dengan `gh` bila tersedia.
- **Housekeeping**: tiga patch basi dihapus; `GRIPHUB.md` menjadi penunjuk singkat ke README.

## 0.3.2 — 2026-12-15

Perbaikan dari review pra-rilis menyeluruh.

- **Biaya cache**: token cache ditagih memakai tarif portal GripHub, bukan tarif input biasa.
- **Saldo basi**: saldo lama ditandai di TUI dan gate mengikuti saldo live; health mengikuti model terpilih.
- **Updater**: build GripHub menolak memasang rilis opencode upstream atau paket feed arbitrer.
- **Secret scan**: memindai kunci GripHub dan riwayat fork, bukan hanya berkas kerja.
- **Installer**: mengembalikan binary lama bila build baru gagal, dan menyiapkan staging serta backup binary Windows sebelum menimpa.
- **Uninstall**: mengenali dan membersihkan instalasi GripHub, termasuk direktori cache lama.
- **Gate floor**: request diblokir berdasarkan floor model, dan diskon loyalitas diperhitungkan.
- **Reroute**: model cepat tetap di tier-nya saat pengalihan, dan pengalihan ditampilkan ke pengguna.
- **Rupiah picker**: harga model dikutip dalam Rupiah dengan floor per request.
- **CI/rilis**: workflow upstream yang tidak relevan dihapus, semua test GripHub dijalankan, action dipin ke SHA, provenance diatribusikan, aset rilis tidak pernah ditimpa, dan catatan rilis kini memuat daftar commit serta petunjuk verifikasi.
- **Smoke rilis**: setiap arsip dijalankan di runner native sebelum publish, sehingga target hasil cross-compile tidak terbit tanpa bukti binary berjalan.
- **Keamanan**: kunci environment GripHub diredaksi dari log dan lokasi penyimpanannya didokumentasikan.
- **Dokumentasi**: README lengkap untuk fitur, pemasangan, konfigurasi, dan rilis.
- **Identitas**: upsell OpenCode Go, tautan/schema/User-Agent opencode.ai dipotong; nama database, log, dan plugin id memakai `griphub` dengan migrasi database yang aman.
- **Tema**: kontras light memenuhi WCAG AA dan logo raster punya palet mode terang.
- **Header**: pemakaian konteks dibulatkan ke bawah dan nama model dipotong dengan elipsis.
- **Bahasa**: permukaan utama TUI diterjemahkan ke Indonesia; istilah teknis tetap Inggris.
- **Katalog**: `script/griphub/sync.ts` memakai aturan plugin yang sama dan mempertahankan komentar JSONC saat menulis config.
- **Dokumentasi**: `UPSTREAM.md` dan `CREDITS.md`; README memakai floor model, biaya cache, dan batas kredit yang sebenarnya.
