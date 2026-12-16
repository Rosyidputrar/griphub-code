#!/bin/sh
# Regression tests for the secret-scan patterns. Tokens are assembled at
# runtime so this test file does not itself look like a committed secret.
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
scanner="$script_dir/secret-scan.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/griphub-secret-scan.XXXXXX")
trap 'rm -rf "$tmp"' EXIT HUP INT TERM

fail() {
  echo "secret-scan.test: $*" >&2
  exit 1
}

expect_finding() {
  name=$1
  token=$2
  dir="$tmp/$name"
  mkdir -p "$dir"
  printf 'value = "%s"\n' "$token" >"$dir/sample.txt"
  if bash "$scanner" "$dir" >"$tmp/output" 2>&1; then
    fail "expected a finding for $name"
  fi
  grep -q 'potential secrets found' "$tmp/output" || fail "missing finding output for $name"
  if [ -s "$tmp/output" ] && grep -q "$token" "$tmp/output"; then
    fail "scanner printed the full $name token"
  fi
}

sk_proj=$(printf 'sk-%s%s' 'proj-' 'QWERTYUIOPASDFGHJKLZXCVB1234')
sk_hyphen=$(printf 'sk-%s' 'live-QWERTYUIOPASDFGHJKLZXCVB1234')
slack_bot=$(printf 'xoxb-%s' '1234567890ABCDEFGHIJ')
github_oauth=$(printf 'gho_%s' 'ABCDEFGHIJKLMNOPQRSTUVWX')
github_classic=$(printf 'ghp_%s' 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')
griphub_pat=$(printf 'gph_%s' 'ABCDEFGHIJKLMNOPQRSTUVWX')

expect_finding sk-proj "$sk_proj"
expect_finding sk-hyphen "$sk_hyphen"
expect_finding slack-bot "$slack_bot"
expect_finding github-oauth "$github_oauth"
expect_finding github-classic "$github_classic"
expect_finding griphub-pat "$griphub_pat"

# Placeholder values used by docs and fixtures must stay allowlisted.
mkdir -p "$tmp/clean"
printf '%s\n' \
  'sk-123456789012345678901234' \
  'sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345' \
  'ghr_ABCDEFGHIJKLMNOP' >"$tmp/clean/sample.txt"
if ! bash "$scanner" "$tmp/clean" >"$tmp/output" 2>&1; then
  cat "$tmp/output" >&2
  fail "allowlisted placeholders produced a finding"
fi

echo "secret-scan.test: OK"
