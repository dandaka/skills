#!/usr/bin/env bash
# Ask for a secret's value in the terminal (input hidden) and store it in Infisical.
# The value is never echoed, Infisical masks it in its output, and it never goes on
# a command line: it is handed over through a file descriptor (NAME=@<(printf ...)),
# and printf is a shell builtin, so it never shows up in the process list either.
#
# Usage: set-secret.sh NAME [PATH=/] [ENV=dev]
# Run from the project folder, so the CLI picks up its .infisical.json / .infisical.yaml.
# No such file? Set INFISICAL_PROJECT_ID (and INFISICAL_PROFILE for another org): they are
# passed on as --projectId / --profile. Without either, the script refuses to guess.
set -euo pipefail

name="${1:?usage: set-secret.sh NAME [PATH] [ENV]}"
path="${2:-/}"
env="${3:-dev}"

if [[ ! "$name" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
  echo "Secret name must be UPPER_SNAKE_CASE: $name" >&2
  exit 1
fi

extra=()
[[ -n "${INFISICAL_PROJECT_ID:-}" ]] && extra+=(--projectId="$INFISICAL_PROJECT_ID")
[[ -n "${INFISICAL_PROFILE:-}" ]] && extra+=(--profile="$INFISICAL_PROFILE")
if [[ ${#extra[@]} -eq 0 && ! -f .infisical.json && ! -f .infisical.yaml ]]; then
  echo "No .infisical.json here and INFISICAL_PROJECT_ID is not set: refusing to guess the project." >&2
  exit 1
fi

read -rsp "Value for $name (input hidden, Enter to save): " value </dev/tty
echo >&2
if [[ -z "$value" ]]; then
  echo "Empty value, nothing stored." >&2
  exit 1
fi

infisical secrets set "$name"=@<(printf '%s' "$value") --env="$env" --path="$path" "${extra[@]}" --silent >/dev/null
unset value

len=$(infisical secrets get "$name" --env="$env" --path="$path" "${extra[@]}" --plain --silent | tr -d '\n' | wc -c | tr -d ' ')
echo "Stored $name in Infisical (${INFISICAL_PROJECT_ID:-project from .infisical.json}, env $env, path $path), $len characters." >&2
