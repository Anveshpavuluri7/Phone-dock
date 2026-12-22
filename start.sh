#!/usr/bin/env sh
# Phone Dock companion launcher (Linux / macOS). Needs Node.js 18+.
set -e
cd "$(dirname "$0")/desktop"
[ -d node_modules ] || npm install --no-fund --no-audit
exec node bin/phonedock.js "$@"
