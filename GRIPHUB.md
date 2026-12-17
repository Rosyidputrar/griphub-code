# GripHub

Panduan lengkap — pasang, konfigurasi, keamanan, dan kredit — ada di [README.md](README.md).

Linux / macOS:
```sh
curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/v0.3.9/install.sh | sh
```

Windows (PowerShell):
```powershell
irm https://raw.githubusercontent.com/Rosyidputrar/griphub-code/v0.3.9/install.ps1 | iex
```

Kedua perintah memakai tag rilis `v0.3.9` yang tidak dipindahkan; untuk versi berikutnya ganti angka tag pada URL. Installer tetap mengunduh arsip rilis terbaru (atau sesuai `GRIPHUB_VERSION`).

`GRIPHUB_BASE_URL` wajib `https://`; HTTP hanya diterima untuk `localhost`, `127.0.0.1`, atau `[::1]`. Dengan `GRIPHUB_VERIFY_ATTESTATION=1`, installer memverifikasi atestasi provenance memakai `gh` 2.49+; bila `gh` tidak ada atau terlalu lama, langkah itu dilewati.
