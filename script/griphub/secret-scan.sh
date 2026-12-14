#!/bin/sh
# GripHub secret scan: fail the build when API keys or private keys are committed.
#
# Usage:
#   bash script/griphub/secret-scan.sh            # scan tracked files from repo root
#   bash script/griphub/secret-scan.sh <dir>      # scan a directory recursively (for tests)
#
# Exit codes: 0 clean, 1 findings, 2 usage error.
set -eu

usage() {
  echo "usage: $0 [directory]" >&2
  exit 2
}

# Mask a matched value so the full secret is never printed.
# Example: sk-<redacted> -> sk-A…2345 (the full value is never printed)
mask() {
  value=$1
  length=${#value}
  if [ "$length" -le 8 ]; then
    printf '%s…' "${value%"${value#??}"}"
  else
    printf '%s…%s' "${value%"${value#????}"}" "${value#"${value%????}"}"
  fi
}

# .env files that are tracked are a finding unless they are known templates.
is_env_file() {
  base=${1##*/}
  case $base in
    .env.example | .env.sample | .env.template) return 1 ;;
    .env | .env.*) return 0 ;;
    *) return 1 ;;
  esac
}

mode=
target=
findings=0

report() {
  path=$1
  lineno=$2
  content=$3
  pattern=$4
  label=$5
  allowed=$6

  token=$(printf '%s\n' "$content" | grep -o -E -m 1 -e "$pattern" || true)
  if [ -z "$token" ]; then
    printf '%s:%s: %s\n' "$path" "$lineno" "$label"
    findings=1
    return 0
  fi
  if [ -n "$allowed" ] && [ "$token" = "$allowed" ]; then
    return 0
  fi
  printf '%s:%s: %s %s\n' "$path" "$lineno" "$label" "$(mask "$token")"
  findings=1
}

scan_pattern() {
  pattern=$1
  label=$2
  allowed=${3:-}

  if [ "$mode" = repo ]; then
    matches=$(git grep -nI -E -e "$pattern" -- . || true)
  else
    matches=$(find "$target" -name .git -prune -o -type f -exec grep -HnI -E -e "$pattern" {} + 2>/dev/null || true)
  fi

  while IFS= read -r entry; do
    [ -n "$entry" ] || continue
    rest=${entry#*:}
    path=${entry%%:*}
    lineno=${rest%%:*}
    content=${rest#*:}
    report "$path" "$lineno" "$content" "$pattern" "$label" "$allowed"
  done <<EOF
$matches
EOF
}

scan_env_files() {
  if [ "$mode" = repo ]; then
    files=$(git ls-files)
  else
    files=$(find "$target" -name .git -prune -o -type f -print)
  fi

  while IFS= read -r path; do
    [ -n "$path" ] || continue
    if is_env_file "$path"; then
      printf '%s:0: tracked env file (not allowlisted)\n' "$path"
      findings=1
    fi
  done <<EOF
$files
EOF
}

if [ "$#" -gt 1 ]; then
  usage
fi

if [ "$#" -eq 1 ]; then
  if [ ! -d "$1" ]; then
    echo "secret-scan: not a directory: $1" >&2
    exit 2
  fi
  mode=dir
  target=$1
else
  mode=repo
  repo=$(git rev-parse --show-toplevel 2>/dev/null) || {
    echo "secret-scan: not inside a git repository" >&2
    exit 2
  }
  cd "$repo"
fi

# GripHub/OpenAI style API keys. The fake upstream fixture is allowlisted.
scan_pattern 'sk-[A-Za-z0-9]{20,}' 'api-key' 'sk-123456789012345678901234'
# GitHub fine-grained and classic tokens.
scan_pattern 'github_pat_[A-Za-z0-9_]{20,}' 'github-token' ''
scan_pattern 'ghp_[A-Za-z0-9]{30,}' 'github-token' ''
# AWS access key IDs. AWS documentation example key is allowlisted.
scan_pattern 'AKIA[0-9A-Z]{16}' 'aws-access-key' 'AKIAIOSFODNN7EXAMPLE'
# PEM private key headers.
scan_pattern '-----BEGIN (RSA |OPENSSH |EC |PGP )?PRIVATE KEY-----' 'private-key' ''

scan_env_files

if [ "$findings" -ne 0 ]; then
  echo "secret-scan: potential secrets found" >&2
  exit 1
fi

echo "secret-scan: clean"
exit 0
