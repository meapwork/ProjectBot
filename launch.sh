#!/usr/bin/env sh
# Starts ProjectBot. Same as: npm run launch
if [ -t 1 ]; then printf '\033]0;%s\007' 'ProjectBot'; fi
set -e
cd "$(dirname "$0")"
exec node scripts/run-app.mjs "$@"
