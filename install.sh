#!/bin/sh
set -eu

case "${1:-}" in
  ""|--dock) ;;
  --help|-h) printf 'Usage: ./install.sh [--dock]\n--dock replaces the pinned Slack shortcut with Slackmoji.\n'; exit 0 ;;
  *) printf 'Unknown option: %s\n' "$1" >&2; exit 1 ;;
esac
[ "$#" -le 1 ] || { printf 'Too many arguments.\n' >&2; exit 1; }
[ "$(uname -s)" = Darwin ] || { printf 'Slackmoji currently requires macOS.\n' >&2; exit 1; }
command -v node >/dev/null 2>&1 || { printf 'Install Node.js 22 or newer first.\n' >&2; exit 1; }
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' || {
  printf 'Node.js 22 or newer is required.\n' >&2; exit 1;
}
xcode-select -p >/dev/null 2>&1 || { printf 'Install Apple command-line tools: xcode-select --install\n' >&2; exit 1; }
cd -- "$(dirname -- "$0")"
exec node install-app.mjs "$@"
