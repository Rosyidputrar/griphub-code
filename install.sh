#!/bin/sh
# Installer GripHub untuk Linux dan macOS.
#
# Pakai cepat:
#   curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/v0.3.9/install.sh | sh
#
# Override lewat env:
#   GRIPHUB_VERSION      versi rilis tanpa awalan "v" (kosong = latest)
#   GRIPHUB_INSTALL_DIR  direktori tujuan (default: $HOME/.local/bin)
#   GRIPHUB_BASE_URL     basis URL rilis (wajib https://; HTTP hanya untuk localhost)
#   GRIPHUB_LIB_DIR      opsional: salin file pendukung (mis. LICENSE) ke sini
#   GRIPHUB_UNINSTALL    1 = lepas binary GripHub dari direktori tujuan
#   GRIPHUB_VERIFY_ATTESTATION  1 = verifikasi atestasi arsip dengan `gh` 2.49+ (bila ada)
#
# Tidak perlu root. Installer tidak pernah memanggil sudo.

set -eu

DEFAULT_BASE_URL="https://github.com/Rosyidputrar/griphub-code/releases"

say() {
  printf '%s\n' "$*"
}

err() {
  printf 'error: %s\n' "$*" >&2
}

die() {
  err "$*"
  exit 1
}

# Jalankan binary dari direktori tujuannya agar binary yang bergantung pada
# lokasi/nama pemanggilan tidak lolos smoke test karena path sementara.
smoke_test() {
  ( cd "$INSTALL_DIR" && "$1" --version ) >/dev/null 2>&1
}

is_griphub_binary() {
  _path=$1
  [ -f "$_path" ] && [ -x "$_path" ] || return 1
  _output=$("$_path" --version 2>/dev/null) || return 1
  case "$_output" in
    *[Gg][Rr][Ii][Pp][Hh][Uu][Bb]*) return 0 ;;
  esac
  return 1
}

uninstall() {
  TARGET="$INSTALL_DIR/griphub"
  if [ -e "$TARGET" ]; then
    is_griphub_binary "$TARGET" || die "$TARGET bukan binary GripHub yang dikenali; tidak dihapus."
    rm -f "$TARGET" || die "Gagal menghapus $TARGET"
    say "GripHub dihapus: $TARGET"
  else
    say "Tidak ada binary GripHub di $TARGET."
  fi

  case ":${PATH:-}:" in
    *":$INSTALL_DIR:"*)
      say ""
      say "$INSTALL_DIR masih ada di PATH. Hapus entri itu dari ~/.profile, ~/.bashrc, atau ~/.zshrc."
      ;;
    *)
      say ""
      say "$INSTALL_DIR tidak ada di PATH; tidak ada entri PATH yang perlu dihapus."
      ;;
  esac
  say "File lain tidak diubah."
  exit 0
}

usage() {
  cat <<'EOF'
Installer GripHub

Penggunaan:
  install.sh [--version <versi>] [--uninstall] [-h|--help]

Opsi:
  --version <versi>  Pasang versi tertentu, mis. 0.1.0 atau v0.1.0.
                     Tanpa opsi ini, arsip terbaru (latest) diunduh, termasuk
                     saat skrip installer diambil dari URL tag rilis.
  --uninstall        Hapus binary GripHub dari direktori tujuan.
  -h, --help         Tampilkan bantuan ini.

Variabel lingkungan:
  GRIPHUB_VERSION      Sama seperti --version (kosong = latest).
  GRIPHUB_INSTALL_DIR  Direktori tujuan binary (default: $HOME/.local/bin).
  GRIPHUB_BASE_URL     Basis URL rilis; wajib https:// kecuali host localhost,
                       127.0.0.1, atau [::1] (HTTP untuk pengembangan lokal).
  GRIPHUB_LIB_DIR      Opsional; direktori untuk file pendukung dari arsip.
  GRIPHUB_UNINSTALL    Set 1 untuk lepas pasang (sama seperti --uninstall).
  GRIPHUB_VERIFY_ATTESTATION  Set 1 untuk verifikasi atestasi provenance dengan
                       `gh` 2.49+ bila tersedia; tanpa `gh` atau dengan `gh`
                       lama langkah ini dilewati.

Contoh:
  curl -fsSL .../install.sh | sh
  curl -fsSL .../install.sh | sh -s -- --version 0.1.0
  GRIPHUB_INSTALL_DIR="$HOME/bin" sh install.sh
  sh install.sh --uninstall
EOF
}

INSTALL_DIR="${GRIPHUB_INSTALL_DIR:-}"
BASE_URL="${GRIPHUB_BASE_URL:-$DEFAULT_BASE_URL}"
VERSION="${GRIPHUB_VERSION:-}"
LIB_DIR="${GRIPHUB_LIB_DIR:-}"
UNINSTALL=0
if [ "${GRIPHUB_UNINSTALL:-}" = 1 ]; then
  UNINSTALL=1
fi

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version)
      [ "$#" -ge 2 ] || die "Opsi --version butuh nilai, mis. --version 0.1.0"
      VERSION="$2"
      shift 2
      ;;
    --version=*)
      VERSION="${1#--version=}"
      shift
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      err "Opsi tidak dikenal: $1"
      usage >&2
      exit 1
      ;;
  esac
done

if [ -z "$INSTALL_DIR" ]; then
  HOME_DIR="${HOME:-}"
  [ -n "$HOME_DIR" ] || die "HOME kosong. Set GRIPHUB_INSTALL_DIR secara eksplisit, mis. GRIPHUB_INSTALL_DIR=\"\$PWD/bin\"."
  [ "$HOME_DIR" != "/" ] || die "HOME tidak valid (/). Set GRIPHUB_INSTALL_DIR secara eksplisit, mis. GRIPHUB_INSTALL_DIR=\"\$PWD/bin\"."
  INSTALL_DIR="$HOME_DIR/.local/bin"
fi

[ -n "$INSTALL_DIR" ] || die "GRIPHUB_INSTALL_DIR tidak boleh kosong"
BASE_URL="${BASE_URL%/}"

# Tolak basis URL tidak aman sebelum ada unduhan. HTTP hanya untuk loopback
# agar pengujian lokal tetap mungkin; host lain wajib https://.
BASE_URL_CHECK=$(printf '%s' "$BASE_URL" | tr '[:upper:]' '[:lower:]')
case "$BASE_URL_CHECK" in
  https://[!/]*) ;;
  http://localhost|http://localhost/*|http://localhost:*|http://127.0.0.1|http://127.0.0.1/*|http://127.0.0.1:*|http://\[::1\]|http://\[::1\]/*|http://\[::1\]:*) ;;
  *) die "GRIPHUB_BASE_URL harus https:// (HTTP hanya untuk localhost, 127.0.0.1, atau [::1]): $BASE_URL" ;;
esac

# Versi harus semver tanpa awalan "v"; menolak spasi, slash, dan "..".
if [ -n "$VERSION" ]; then
  VERSION="${VERSION#v}"
  case "$VERSION" in
    *..*) die "Versi tidak valid: '$VERSION'. Gunakan format X.Y.Z, mis. 0.1.0." ;;
    *[!0-9A-Za-z.+-]*) die "Versi tidak valid: '$VERSION'. Gunakan format X.Y.Z, mis. 0.1.0." ;;
  esac
  if ! printf '%s\n' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$'; then
    die "Versi tidak valid: '$VERSION'. Gunakan format X.Y.Z, mis. 0.1.0."
  fi
fi

if [ "$UNINSTALL" -eq 1 ]; then
  uninstall
fi

# Deteksi platform.
OS_NAME=$(uname -s 2>/dev/null || true)
case "$OS_NAME" in
  Linux) OS=linux ;;
  Darwin) OS=darwin ;;
  *) die "OS tidak didukung: ${OS_NAME:-tidak diketahui}. Installer ini hanya untuk Linux dan macOS." ;;
esac

ARCH_NAME=$(uname -m 2>/dev/null || true)
case "$ARCH_NAME" in
  x86_64|amd64) ARCH=x86_64 ;;
  aarch64|arm64) ARCH=aarch64 ;;
  *) die "Arsitektur tidak didukung: ${ARCH_NAME:-tidak diketahui}. Butuh x86_64 atau aarch64." ;;
esac

case "$OS-$ARCH" in
  linux-x86_64) ASSET=griphub-linux-x64.tar.gz ;;
  linux-aarch64) ASSET=griphub-linux-arm64.tar.gz ;;
  darwin-x86_64) ASSET=griphub-darwin-x64.tar.gz ;;
  darwin-aarch64) ASSET=griphub-darwin-arm64.tar.gz ;;
  *) die "Kombinasi platform tidak didukung: $OS/$ARCH" ;;
esac

if [ -n "$VERSION" ]; then
  RELEASE_URL="$BASE_URL/download/v$VERSION"
else
  RELEASE_URL="$BASE_URL/latest/download"
fi

ARCHIVE_URL="$RELEASE_URL/$ASSET"
SUMS_URL="$RELEASE_URL/SHA256SUMS"

# Pilih alat unduh dan verifikasi.
if command -v curl >/dev/null 2>&1; then
  DOWNLOADER=curl
elif command -v wget >/dev/null 2>&1; then
  DOWNLOADER=wget
else
  die "Butuh curl atau wget untuk mengunduh rilis."
fi

if command -v sha256sum >/dev/null 2>&1; then
  SHA256=sha256sum
elif command -v shasum >/dev/null 2>&1; then
  SHA256=shasum
else
  die "Butuh sha256sum atau shasum untuk memverifikasi checksum."
fi

download() {
  _url=$1
  _out=$2
  if [ "$DOWNLOADER" = curl ]; then
    curl -fsSL --retry 3 --connect-timeout 15 -o "$_out" "$_url"
  else
    wget -q --timeout=30 --tries=3 -O "$_out" "$_url"
  fi
}

sha256_of() {
  if [ "$SHA256" = sha256sum ]; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/griphub-install.XXXXXX") || die "Gagal membuat direktori sementara."
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

# Tolak arsip yang bisa menulis di luar direktori ekstraksi atau berisi
# symlink/device. Hanya file dan direktori biasa yang diterima.
validate_archive() {
  _archive=$1
  tar -tzf "$_archive" >"$TMP_DIR/entries" 2>/dev/null || {
    err "Gagal membaca daftar isi arsip."
    return 1
  }
  while IFS= read -r _entry; do
    case "$_entry" in
      /*)
        err "Arsip berisi path absolut: $_entry"
        return 1
        ;;
      ..|../*|*/..|*/../*)
        err "Arsip berisi path tidak aman: $_entry"
        return 1
        ;;
    esac
  done <"$TMP_DIR/entries"

  if ! tar -tvzf "$_archive" 2>/dev/null | awk 'NF && $1 !~ /^[-d]/ { exit 1 }'; then
    err "Arsip berisi symlink/device atau tipe entri yang tidak didukung."
    return 1
  fi
  return 0
}

# Verifikasi atestasi provenance opsional. Default: lewati, sehingga `gh` tidak
# menjadi dependency. Bila diminta tetapi `gh` tidak ada atau terlalu lama
# (tanpa subcommand `attestation`), instalasi tetap jalan.
verify_attestation() {
  _archive=$1
  if [ "${GRIPHUB_VERIFY_ATTESTATION:-}" != 1 ]; then
    return 0
  fi
  if ! command -v gh >/dev/null 2>&1; then
    say "GRIPHUB_VERIFY_ATTESTATION=1, tetapi 'gh' tidak ditemukan; verifikasi atestasi dilewati."
    return 0
  fi
  if ! gh attestation verify --help >/dev/null 2>&1; then
    say "gh terlalu lama/tidak mendukung attestation; verifikasi dilewati."
    return 0
  fi
  say "Memverifikasi atestasi provenance ..."
  if ! gh attestation verify "$_archive" --repo Rosyidputrar/griphub-code >/dev/null 2>&1; then
    die "Verifikasi atestasi gagal untuk $ASSET. Instalasi dibatalkan; tidak ada file yang diubah."
  fi
  say "Atestasi OK."
}

say "Mengunduh $ASSET dari $RELEASE_URL ..."
download "$ARCHIVE_URL" "$TMP_DIR/$ASSET" || die "Gagal mengunduh $ARCHIVE_URL"
download "$SUMS_URL" "$TMP_DIR/SHA256SUMS" || die "Gagal mengunduh $SUMS_URL"

EXPECTED=$(awk -v f="$ASSET" '$2 == f { print $1; exit }' "$TMP_DIR/SHA256SUMS")
[ -n "$EXPECTED" ] || die "Checksum untuk $ASSET tidak ditemukan di SHA256SUMS."
ACTUAL=$(sha256_of "$TMP_DIR/$ASSET")
[ "$EXPECTED" = "$ACTUAL" ] || die "Checksum tidak cocok untuk $ASSET (harap: $EXPECTED, dapat: $ACTUAL)."
say "Checksum OK."

verify_attestation "$TMP_DIR/$ASSET"

mkdir -p "$TMP_DIR/extract"
validate_archive "$TMP_DIR/$ASSET" || die "Arsip $ASSET ditolak: entri tidak aman atau tipe tidak didukung."
tar -xzf "$TMP_DIR/$ASSET" -C "$TMP_DIR/extract" || die "Gagal mengekstrak arsip."
BIN="$TMP_DIR/extract/griphub"
[ -f "$BIN" ] || die "Arsip tidak berisi executable griphub."

mkdir -p "$INSTALL_DIR" || die "Tidak bisa membuat direktori $INSTALL_DIR"
INSTALL_DIR=$(CDPATH= cd "$INSTALL_DIR" && pwd) || die "Tidak bisa mengakses direktori $INSTALL_DIR"
TARGET="$INSTALL_DIR/griphub"
NEW="$TARGET.new"
BACKUP="$TARGET.bak"

cp "$BIN" "$NEW" || die "Gagal menyalin binary ke $NEW"
chmod 0755 "$NEW" || die "Gagal mengatur mode executable pada $NEW"

if ! smoke_test "$NEW"; then
  rm -f "$NEW"
  die "Smoke test binary baru gagal: $NEW --version tidak berhasil. Binary baru dihapus; binary lama tetap utuh (pemulihan tidak diperlukan)."
fi

HAD_TARGET=0
if [ -e "$TARGET" ]; then
  HAD_TARGET=1
  rm -f "$BACKUP"
  cp -p "$TARGET" "$BACKUP" || {
    rm -f "$NEW"
    die "Gagal membuat backup $BACKUP; $TARGET tidak diubah."
  }
fi

if ! mv -f "$NEW" "$TARGET"; then
  rm -f "$NEW"
  if [ "$HAD_TARGET" -eq 1 ] && mv -f "$BACKUP" "$TARGET"; then
    die "Gagal memasang binary baru; binary lama dipulihkan."
  fi
  die "Gagal memasang binary baru ke $TARGET."
fi

if ! smoke_test "$TARGET"; then
  if [ "$HAD_TARGET" -eq 1 ]; then
    if mv -f "$BACKUP" "$TARGET"; then
      die "Smoke test target final gagal: $TARGET --version tidak berhasil. Binary lama dipulihkan."
    fi
    die "Smoke test target final gagal: $TARGET --version tidak berhasil. Pemulihan otomatis gagal; backup ada di $BACKUP."
  fi
  rm -f "$TARGET"
  die "Smoke test target final gagal: $TARGET --version tidak berhasil. Binary baru dihapus; tidak ada binary lama."
fi

if [ "$HAD_TARGET" -eq 1 ]; then
  rm -f "$BACKUP"
fi

if [ -n "$LIB_DIR" ]; then
  mkdir -p "$LIB_DIR" || die "Tidak bisa membuat GRIPHUB_LIB_DIR=$LIB_DIR"
  for _entry in "$TMP_DIR/extract"/*; do
    [ -e "$_entry" ] || continue
    _name=${_entry##*/}
    if [ "$_name" != griphub ]; then
      cp -R "$_entry" "$LIB_DIR/" || die "Gagal menyalin $_name ke $LIB_DIR"
    fi
  done
fi

INSTALLED_VERSION=$("$TARGET" --version 2>/dev/null || true)
say "GripHub terpasang: $TARGET${INSTALLED_VERSION:+ ($INSTALLED_VERSION)}"

case ":${PATH:-}:" in
  *":$INSTALL_DIR:"*) ;;
  *)
    say ""
    say "Direktori $INSTALL_DIR belum ada di PATH. Tambahkan dengan:"
    say "  export PATH=\"$INSTALL_DIR:\$PATH\""
    say "Lalu tambahkan baris itu ke ~/.profile, ~/.bashrc, atau ~/.zshrc."
    say "Installer tidak mengubah file konfigurasi shell secara otomatis."
    ;;
esac

say "Selesai. Jalankan 'griphub' untuk memulai."
