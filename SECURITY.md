# Keamanan

`griphub code` adalah klien TUI untuk GripHub Router, di-fork dari opencode (MIT). Dokumen ini menjelaskan cakupan, model ancaman, dan cara melaporkan masalah keamanan.

## Cakupan

Laporan yang relevan antara lain:

- **Key dan credential** — kebocoran `GRIPHUB_API_KEY` atau secret lain, penyimpanan yang tidak semestinya, ikut tercetaknya secret di log/output.
- **Installer dan updater** — verifikasi checksum, penulisan binary, jalur pembaruan yang dapat diarahkan ke paket lain.
- **Supply chain rilis** — workflow rilis, artefak, dan checksum yang dapat dimanipulasi.
- **Plugin provider** — `packages/core/src/plugin/provider/griphub*.ts`, termasuk penanganan respons API, fallback model, dan data saldo.
- **TUI injection** — konten dari model atau server yang dapat mengeksekusi escape sequence, merusak terminal, atau menyamar sebagai UI tepercaya.

## Model ancaman

### Tidak ada sandbox

`griphub code` **tidak** men-sandbox agen. Sistem permission adalah fitur UX untuk membantu pengguna mengetahui tindakan agen; sistem itu meminta konfirmasi sebelum menjalankan perintah atau menulis file, tetapi bukan isolasi keamanan. Jika butuh isolasi nyata, jalankan di dalam container atau VM.

### Redaksi best effort

Nilai secret dari EnvSecret dan `GRIPHUB_API_KEY` diusahakan disamarkan dari output tool/shell. Ini **bukan jaminan**: prompt injection, perintah yang membaca environment lewat jalur tak terduga, atau agen yang tidak di-sandbox masih dapat membocorkan nilai. Rotasi key bila ada keraguan. Detail penyimpanan dan redaksi ada di bagian Keamanan pada [`README.md`](./README.md#keamanan).

### Server mode

Server mode bersifat opt-in. Saat diaktifkan, set `OPENCODE_SERVER_PASSWORD` untuk mewajibkan HTTP Basic Auth. Tanpa itu server berjalan tanpa autentikasi (dengan peringatan). Mengamankan server adalah tanggung jawab pengguna; fungsionalitas yang disediakannya bukan kerentanan.

### Di luar cakupan

| Kategori | Alasan |
| --- | --- |
| **Akses server saat opt-in** | Jika server mode diaktifkan, akses API adalah perilaku yang diharapkan |
| **Sandbox escape** | Sistem permission bukan sandbox (lihat di atas) |
| **Penanganan data oleh provider LLM** | Data yang dikirim ke provider dikelola oleh kebijakan provider tersebut |
| **Perilaku MCP server** | MCP server eksternal yang dikonfigurasi pengguna berada di luar trust boundary |
| **File config yang dimodifikasi pengguna** | Pengguna mengontrol config sendiri; mengubahnya bukan vektor serangan |

## Melaporkan masalah keamanan

Gunakan **GitHub Security Advisories** pada tab *Security* → *Report a vulnerability* di repo [`Rosyidputrar/griphub-code`](https://github.com/Rosyidputrar/griphub-code/security/advisories/new). Ini kanal privat yang disarankan agar detail sensitif tidak terekspos.

Jika private vulnerability reporting belum aktif atau tidak dapat diakses:

1. Buka issue singkat di [Issues repo](https://github.com/Rosyidputrar/griphub-code/issues) **tanpa detail sensitif**, key, atau langkah eksploitasi.
2. Minta maintainer membuka kanal privat, lalu kirim detail lengkap di sana.

Laporan yang dibantu AI tetap diterima. Kami hanya meminta repro yang jelas dan dapat diverifikasi; jika belum ada, jelaskan gejalanya sedetail mungkin. Maintainer menangani laporan secara **best effort**; tidak ada SLA atau jaminan waktu respons. Kami akan berusaha mengonfirmasi laporan yang valid dan mengoordinasikan perbaikan sebelum publikasi.
