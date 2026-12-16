#!/bin/sh
# GripHub secret scan: fail the build when API keys or private keys are committed.
#
# Usage:
#   bash script/griphub/secret-scan.sh            # scan tracked files from repo root
#   bash script/griphub/secret-scan.sh --history  # scan GripHub commits since the fork point
#   bash script/griphub/secret-scan.sh <dir>      # scan a directory recursively (for tests)
#
# Exit codes: 0 clean, 1 findings, 2 usage error.
set -eu

# Last upstream commit at the GripHub fork; history mode never scans before it.
fork_base=e623b99c11

usage() {
  echo "usage: $0 [--history | directory]" >&2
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

  tokens=$(printf '%s\n' "$content" | grep -o -E -e "$pattern" || true)
  if [ -z "$tokens" ]; then
    printf '%s:%s: %s\n' "$path" "$lineno" "$label"
    findings=1
    return 0
  fi

  while IFS= read -r token; do
    [ -n "$token" ] || continue
    is_allowed=0
    if [ -n "$allowed" ]; then
      # Allowlisted values are space-separated; matched secrets never contain spaces.
      for candidate in $allowed; do
        if [ "$token" = "$candidate" ]; then
          is_allowed=1
        fi
      done
    fi
    if [ "$is_allowed" -eq 1 ]; then
      continue
    fi
    printf '%s:%s: %s %s\n' "$path" "$lineno" "$label" "$(mask "$token")"
    findings=1
    return 0
  done <<EOF
$tokens
EOF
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

# Keep every pattern in one place so working-tree and history scans stay in sync.
scan_all_patterns() {
  scan=$1
  # GripHub/OpenAI style API keys, including prefixed forms such as sk-proj-.
  # The leading \b avoids matching name fragments such as "task-type-...".
  # The fake upstream fixtures and the historical documentation example are allowlisted.
  "$scan" '\bsk-[A-Za-z0-9_-]{20,}' 'api-key' 'sk-123456789012345678901234 sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 sk-live-1234567890123456789012345 sk-proj-abcdefghijklmnopqrstuvwxyz1234 sk-live-super-secret-value'
  # GripHub product API keys. Placeholder values from docs/tests are allowlisted.
  "$scan" 'ghr_[A-Za-z0-9]{12,}' 'griphub-key' 'ghr_ABCDEFGHIJKLMNOP'
  # GripHub personal access tokens.
  "$scan" '\bgph_[A-Za-z0-9]{20,}' 'griphub-token' ''
  # Anthropic API keys.
  "$scan" 'sk-ant-[A-Za-z0-9-]{20,}' 'anthropic-key' ''
  # GitHub fine-grained, classic, OAuth, server-to-server, and user tokens.
  "$scan" 'github_pat_[A-Za-z0-9_]{20,}' 'github-token' ''
  "$scan" '\bgh[opsu]_[A-Za-z0-9]{20,}' 'github-token' ''
  # Slack tokens (bot, app-level, user, refresh, etc.).
  "$scan" '\bxox[baprs]-[A-Za-z0-9-]{10,}' 'slack-token' ''
  # AWS access key IDs. AWS documentation example key is allowlisted.
  "$scan" 'AKIA[0-9A-Z]{16}' 'aws-access-key' 'AKIAIOSFODNN7EXAMPLE'
  # PEM private key headers.
  "$scan" '-----BEGIN (RSA |OPENSSH |EC |PGP )?PRIVATE KEY-----' 'private-key' ''
}

scan_history_pattern() {
  pattern=$1
  label=$2
  allowed=${3:-}

  for commit in $history_commits; do
    # Only inspect files changed by the commit: the range is GripHub-only, so no
    # secret can be introduced by an untouched upstream file.
    matches=$(git diff-tree -z --no-commit-id --name-only -r --diff-filter=d "$commit" |
      xargs -0 -r git grep -nI -E -e "$pattern" "$commit" -- || true)
    [ -n "$matches" ] || continue
    short=$(git rev-parse --short "$commit")

    while IFS= read -r entry; do
      [ -n "$entry" ] || continue
      rest=${entry#*:}
      path=${rest%%:*}
      rest=${rest#*:}
      lineno=${rest%%:*}
      content=${rest#*:}

      key="$path:$lineno:$content"
      if grep -Fqx -- "$key" "$seen"; then
        continue
      fi
      printf '%s\n' "$key" >>"$seen"

      report "$short:$path" "$lineno" "$content" "$pattern" "$label" "$allowed"
    done <<EOF
$matches
EOF
  done
}

# Scan every GripHub commit since the fork point. A finding is reported once,
# at the earliest commit where it appears, as <short-hash>:<file>:<line>.
scan_history() {
  if ! git rev-parse --verify --quiet "$fork_base^{commit}" >/dev/null; then
    echo "secret-scan: fork base not found: $fork_base (is this a shallow clone?)" >&2
    exit 2
  fi

  seen=$(mktemp) || {
    echo "secret-scan: cannot create temporary file" >&2
    exit 2
  }
  trap 'rm -f "$seen"' EXIT HUP INT TERM

  history_commits=$(git rev-list --reverse "$fork_base"..HEAD)
  scan_all_patterns scan_history_pattern
}

if [ "$#" -gt 1 ]; then
  usage
fi

if [ "$#" -eq 1 ] && [ "$1" = --history ]; then
  mode=history
  repo=$(git rev-parse --show-toplevel 2>/dev/null) || {
    echo "secret-scan: not inside a git repository" >&2
    exit 2
  }
  cd "$repo"
elif [ "$#" -eq 1 ]; then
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

if [ "$mode" = history ]; then
  scan_history
else
  scan_all_patterns scan_pattern
  scan_env_files
fi

if [ "$findings" -ne 0 ]; then
  echo "secret-scan: potential secrets found" >&2
  exit 1
fi

echo "secret-scan: clean"
exit 0
