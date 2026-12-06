#!/usr/bin/env bash
# Link the plugin into OpenCode's global plugin directory, so `git pull` updates it.
# Usage: ./install.sh [https://your-gateway.example/v1]
set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
config="${XDG_CONFIG_HOME:-$HOME/.config}"
plugins="$config/opencode/plugins"
shipyard="$HOME/.config/shipyard-ai"

mkdir -p "$plugins"
ln -sfn "$repo/shipyard-models.ts" "$plugins/shipyard-models.ts"
echo "Linked $plugins/shipyard-models.ts -> $repo/shipyard-models.ts"

if [[ $# -ge 1 ]]; then
  (umask 077; mkdir -p "$shipyard"; printf '%s\n' "$1" > "$shipyard/base-url")
  echo "Saved gateway URL to $shipyard/base-url"
fi

[[ -s "$shipyard/base-url" || -n "${SHIPYARD_AI_BASE_URL:-}" ]] ||
  echo "Missing gateway URL: rerun with it as an argument, or set SHIPYARD_AI_BASE_URL." >&2
[[ -s "$shipyard/api-key" ]] ||
  echo "Missing API key: save it to $shipyard/api-key (mode 600)." >&2

echo "Restart OpenCode (opencode service restart) to load it, then check: opencode models"
