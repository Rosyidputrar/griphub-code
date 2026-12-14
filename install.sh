#!/bin/sh
# Installer GripHub untuk Linux dan macOS.
#
# Pakai cepat:
#   curl -fsSL https://raw.githubusercontent.com/Rosyidputrar/griphub-code/griphub-v0/install.sh | sh
#
# Override lewat env:
#   GRIPHUB_VERSION      versi rilis tanpa awalan "v" (kosong = latest)
#   GRIPHUB_INSTALL_DIR  direktori tujuan (default: $HOME/.local/bin)
#   GRIPHUB_BASE_URL     basis URL rilis (default: GitHub releases griphub-code)
#   GRIPHUB_LIB_DIR      opsional: salin file pendukung (mis. LICENSE) ke sini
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

usage() {
  cat <<'EOF'
Installer GripHub

Penggunaan:
  install.sh [--version <versi>] [-h|--help]

Opsi:
  --version <versi>  Pasang versi tertentu, mis. 0.1.0 atau v0.1.0.
                     Tanpa opsi ini, rilis terbaru (latest) dipakai.
  -h, --help         Tampilkan bantuan ini.

Variabel lingkungan:
  GRIPHUB_VERSION      Sama seperti --version (kosong = latest).
  GRIPHUB_INSTALL_DIR  Direktori tujuan binary (default: $HOME/.local/bin).
  GRIPHUB_BASE_URL     Basis URL rilis.
  GRIPHUB_LIB_DIR      Opsional; direktori untuk file pendukung dari arsip.

Contoh:
  curl -fsSL .../install.sh | sh
  curl -fsSL .../install.sh | sh -s -- --version 0.1.0
  GRIPHUB_INSTALL_DIR="$HOME/bin" sh install.sh
EOF
}

INSTALL_DIR="${GRIPHUB_INSTALL_DIR:-${HOME:-}/.local/bin}"
BASE_URL="${GRIPHUB_BASE_URL:-$DEFAULT_BASE_URL}"
VERSION="${GRIPHUB_VERSION:-}"
LIB_DIR="${GRIPHUB_LIB_DIR:-}"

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

[ -n "$INSTALL_DIR" ] || die "GRIPHUB_INSTALL_DIR tidak boleh kosong"
BASE_URL="${BASE_URL%/}"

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
  VERSION="${VERSION#v}"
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
    wget -q -O "$_out" "$_url"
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

say "Mengunduh $ASSET dari $RELEASE_URL ..."
download "$ARCHIVE_URL" "$TMP_DIR/$ASSET" || die "Gagal mengunduh $ARCHIVE_URL"
download "$SUMS_URL" "$TMP_DIR/SHA256SUMS" || die "Gagal mengunduh $SUMS_URL"

EXPECTED=$(awk -v f="$ASSET" '$2 == f { print $1; exit }' "$TMP_DIR/SHA256SUMS")
[ -n "$EXPECTED" ] || die "Checksum untuk $ASSET tidak ditemukan di SHA256SUMS."
ACTUAL=$(sha256_of "$TMP_DIR/$ASSET")
[ "$EXPECTED" = "$ACTUAL" ] || die "Checksum tidak cocok untuk $ASSET (harap: $EXPECTED, dapat: $ACTUAL)."
say "Checksum OK."

mkdir -p "$TMP_DIR/extract"
tar -xzf "$TMP_DIR/$ASSET" -C "$TMP_DIR/extract" || die "Gagal mengekstrak arsip."
BIN="$TMP_DIR/extract/griphub"
[ -f "$BIN" ] || die "Arsip tidak berisi executable griphub."

mkdir -p "$INSTALL_DIR" || die "Tidak bisa membuat direktori $INSTALL_DIR"
TARGET="$INSTALL_DIR/griphub"
NEW="$TARGET.new"

cp "$BIN" "$NEW" || die "Gagal menyalin binary ke $NEW"
chmod 0755 "$NEW" || die "Gagal mengatur mode executable pada $NEW"
mv -f "$NEW" "$TARGET" || die "Gagal memasang binary ke $TARGET"

if ! "$TARGET" --version >/dev/null 2>&1; then
  rm -f "$TARGET"
  die "Smoke test gagal: $TARGET --version tidak berhasil. Binary baru dihapus."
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
