#!/usr/bin/env bash
# Package a GripHub CLI build into a deterministic release archive.
#
# Usage: script/griphub/release.sh <target> <output-dir>
#
# Expects the build at
#   packages/cli/dist-release/<target>/cli-<target>/bin/opencode[.exe]
# and writes
#   <output-dir>/griphub-<target>.tar.gz   (Linux/macOS)
#   <output-dir>/griphub-<target>.zip      (Windows)
# with the executable and LICENSE at the archive root.
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "usage: script/griphub/release.sh <target> <output-dir>" >&2
  exit 2
fi

target="$1"
out="$2"

case "$target" in
  linux-x64 | linux-arm64 | darwin-arm64 | darwin-x64 | windows-x64) ;;
  *)
    echo "unsupported target: $target" >&2
    exit 2
    ;;
esac

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
src="$root/packages/cli/dist-release/$target/cli-$target/bin/opencode"
archive_name="griphub-$target"

if [[ "$target" == windows-x64 ]]; then
  src="$src.exe"
  bin_name="griphub.exe"
else
  bin_name="griphub"
fi

[[ -f "$src" ]] || {
  echo "missing built binary: $src" >&2
  exit 1
}
[[ -f "$root/LICENSE" ]] || {
  echo "missing LICENSE: $root/LICENSE" >&2
  exit 1
}

staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT

cp "$src" "$staging/$bin_name"
cp "$root/LICENSE" "$staging/LICENSE"
chmod 0755 "$staging/$bin_name"
chmod 0644 "$staging/LICENSE"
# Fixed timestamps keep archives reproducible across runs.
touch -t 202001010000.00 "$staging/$bin_name" "$staging/LICENSE"

mkdir -p "$out"
# Resolve the output directory before changing into the staging directory.
archive_dir="$(cd "$out" && pwd)"

if [[ "$target" == windows-x64 ]]; then
  archive="$archive_dir/$archive_name.zip"
  if command -v zip >/dev/null 2>&1; then
    (
      cd "$staging"
      TZ=UTC zip -X -q -9 "$archive" "$bin_name" LICENSE
    )
  else
    # Keep local runs working on hosts without the zip CLI.
    python3 - "$staging" "$archive" "$bin_name" <<'PY'
import os
import sys
import zipfile

stage, archive, bin_name = sys.argv[1:4]
with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for name in (bin_name, "LICENSE"):
        info = zipfile.ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = (0o755 if name == bin_name else 0o644) << 16
        with open(os.path.join(stage, name), "rb") as handle:
            zf.writestr(info, handle.read())
PY
  fi
else
  archive="$archive_dir/$archive_name.tar.gz"
  tar --sort=name --mtime='UTC 2020-01-01' --owner=0 --group=0 --numeric-owner \
    -cf - -C "$staging" "$bin_name" LICENSE | gzip -n -9 >"$archive"
fi

echo "wrote $archive"
