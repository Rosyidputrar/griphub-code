# Kredit GripHub

Dokumen ini merangkum syarat kredit yang relevan untuk pemakaian `griphub code`. Angka dan
kebijakan final selalu mengikuti portal [GripHub Router](https://griphubrouter.web.id). Klien ini
adalah antarmuka, bukan penyedia layanan kredit.

## Pembelian dan pemberian

- Kredit **dibeli atau diberikan lewat portal** GripHub. Klien ini tidak menjual, menambah, atau
  mentransfer kredit.
- 1 kredit = **Rp300**. Harga model dinyatakan dalam kredit per 1 juta token, dengan floor minimum
  per request yang berbeda-beda menurut model.
- Harga model, kurs kredit, bonus, dan ketersediaan model dapat berubah. **Cek dashboard sebelum
  top up**; angka di README atau di katalog lokal bisa sudah usang.

## Masa berlaku

- Kredit memiliki masa berlaku **per batch**, bukan satu tanggal kedaluwarsa global. Masa berlaku
  mengikuti dashboard/portal dan umumnya **30–45 hari** per batch (bronze 30, silver 35,
  gold/platinum 40, diamond 45). Nilai ini dapat berubah.
- Batch yang kedaluwarsa tidak otomatis digabung atau diperpanjang oleh klien. Pantau
  `creditExpiresAt` di portal; snapshot lokal hanya salinan yang bisa basi.

## Refund dan kebijakan lain

Klien ini tidak menetapkan kebijakan refund, pembatalan, atau kompensasi. Untuk refund, sengketa
tagihan, bonus yang tidak masuk, atau kebijakan lain, **mengikuti ketentuan GripHub Router; hubungi
dukungan portal**. Jangan menganggap dokumen ini sebagai janji atau pengganti ketentuan resmi.

## Saldo: klien bukan sumber kebenaran

- Saldo yang ditampilkan TUI berasal dari `/api/user-usage` dan disimpan sebagai snapshot lokal
  (`usage.json`, mode `0600`, tanpa API key). Snapshot terikat hash akun, sehingga saldo akun lama
  tidak tampil setelah ganti key.
- Snapshot bisa tertinggal dari portal. **Portal adalah sumber kebenaran** untuk saldo, pemakaian,
  dan tagihan per request (`/api/user-usage/requests`).
- Gate saldo bersifat konservatif dan fail-open: request hanya diblokir oleh pembacaan **live** yang
  berada di bawah floor model yang diminta. Saldo hasil restore dan pembacaan yang gagal tidak
  mengunci. Pembacaan live terakhir tetap berlaku maksimal 5 menit saat refresh gagal.
- Footer `≈Rp` adalah estimasi dari tarif kredit × token (termasuk cache) dan tidak memasukkan floor
  per request maupun diskon loyalitas. Tagihan final tetap di portal.

## Lihat juga

- [README.md](README.md) — pemasangan dan pemakaian
- [UPSTREAM.md](UPSTREAM.md) — status fork dan strategi sync
- [CHANGELOG.md](CHANGELOG.md) — riwayat perubahan
