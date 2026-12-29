#!/usr/bin/env bash
# Sets ProjectBot up as a service on a Linux server (docs/SERVER.md). Run it from the ProjectBot folder:
#
#   sudo bash deploy/install.sh [--port 5480] [--no-browser]
#
# Run it again to update to what is in this folder. The data in /var/lib/projectbot stays.
set -euo pipefail

APP=/opt/projectbot
NODE_DIR=/opt/projectbot-node
HOME_DIR=/var/lib/projectbot
RUN_AS=projectbot
UNIT=/etc/systemd/system/projectbot.service
PORT=''
BROWSER=yes

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\nProjectBot was not installed: %s\n' "$*" >&2; exit 1; }
trap 'echo "Stopped at line $LINENO. Fix what it says above and run this again." >&2' ERR

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:-}"; [[ "$PORT" =~ ^[0-9]{4,5}$ ]] && [ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ] || fail '--port needs a number from 1024 to 65535'; shift 2 ;;
    --no-browser) BROWSER=no; shift ;;
    *) fail "unknown option $1" ;;
  esac
done

SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ "$(id -u)" = 0 ] || fail 'run it with sudo'
[ -f "$SOURCE/scripts/run-app.mjs" ] || fail 'this script belongs in the deploy folder of ProjectBot'
command -v apt-get >/dev/null || fail 'this needs Ubuntu or Debian. docs/SERVER.md says what to do on others'
[ -d /run/systemd/system ] || fail 'this needs systemd'
case "$(uname -m)" in
  x86_64) ARCH=x64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) fail "there is no build of Node.js 22 used here for $(uname -m)" ;;
esac
# Keeps the port of an earlier install.
[ -n "$PORT" ] || PORT="$(sed -n 's/^Environment=PORT=//p' "$UNIT" 2>/dev/null || true)"
PORT="${PORT:-5480}"

say 'Installing what it needs'
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
# The compiler is for terminals: node-pty has no ready-made build for Linux.
apt-get install -y -q ca-certificates curl git xz-utils build-essential python3 lsof
apt-get install -y -q gh || echo 'No GitHub CLI in the package sources: the GitHub tab needs it. See https://cli.github.com'

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Those that server/previewCapture.ts looks for.
if [ -x /usr/bin/google-chrome ] || [ -x /usr/bin/chromium ]; then BROWSER=there; fi
if [ "$BROWSER" = yes ]; then
  say 'Installing a browser for the bots'
  if [ "$ARCH" = x64 ]; then
    curl -fsSL --proto '=https' -o "$WORK/chrome.deb" https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
    chmod 755 "$WORK"
    apt-get install -y -q "$WORK/chrome.deb" fonts-liberation fonts-noto-color-emoji
  elif [ "$(. /etc/os-release && echo "$ID")" = debian ]; then
    apt-get install -y -q chromium fonts-liberation fonts-noto-color-emoji
  else
    echo 'Ubuntu on ARM has Chromium only as a snap, which cannot be used here. The bots go without a browser.'
  fi
fi

say 'Installing Node.js 22'
curl -fsSL --proto '=https' -o "$WORK/sums" https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt
NODE_FILE="$(awk -v end="-linux-$ARCH.tar.xz" 'substr($2, length($2) - length(end) + 1) == end { print $2 }' "$WORK/sums")"
[ -n "$NODE_FILE" ] || fail 'nodejs.org lists no build for this computer'
if [ "$(cat "$NODE_DIR/.from" 2>/dev/null || true)" != "$NODE_FILE" ]; then
  curl -fsSL --proto '=https' -o "$WORK/$NODE_FILE" "https://nodejs.org/dist/latest-v22.x/$NODE_FILE"
  (cd "$WORK" && grep " $NODE_FILE\$" sums | sha256sum -c -) || fail 'the download of Node.js is not what nodejs.org says it is'
  rm -rf "$NODE_DIR.new"
  mkdir -p "$NODE_DIR.new"
  tar -xJf "$WORK/$NODE_FILE" -C "$NODE_DIR.new" --strip-components=1 --no-same-owner
  echo "$NODE_FILE" > "$NODE_DIR.new/.from"
  rm -rf "$NODE_DIR"
  mv "$NODE_DIR.new" "$NODE_DIR"
fi
export PATH="$NODE_DIR/bin:$PATH"

id "$RUN_AS" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$HOME_DIR" --shell /bin/bash "$RUN_AS"
install -d -o "$RUN_AS" -g "$RUN_AS" -m 700 "$HOME_DIR" "$HOME_DIR/data" "$HOME_DIR/projects"

# Beside the running one, so that a build that fails changes nothing.
say 'Building ProjectBot'
rm -rf "$APP.new"
mkdir -p "$APP.new"
tar -C "$SOURCE" --exclude=./node_modules --exclude=./dist --exclude=./data --exclude=./.env \
  --exclude=./.temp --exclude=./Research --exclude=./References --exclude=./AGENT_HANDOVER.md \
  -cf - . | tar -C "$APP.new" -xf - --no-same-owner
# Files that were copied from another computer can be closed to everyone else.
chmod -R u+rwX,go+rX,go-w "$APP.new"
# npm says nothing when the download of a part for this system fails, and the build then cannot start.
build() {
  (cd "$APP.new" && export HOME="$WORK" && npm ci --include=dev --no-audit --no-fund && npm run -s build \
    && node -e "require('node-pty')")
}
for try in 1 2 3; do
  if build; then break; fi
  [ "$try" -lt 3 ] || fail 'it did not build. What went wrong is above'
  say 'That did not work. Trying once more'
  sleep 5
done
echo "$SOURCE" > "$APP.new/.installed-from"

cat > "$UNIT" <<UNIT_END
[Unit]
Description=ProjectBot
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=300
StartLimitBurst=10

[Service]
User=$RUN_AS
WorkingDirectory=$APP
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=$PORT
Environment=DATA_DIR=$HOME_DIR/data
Environment=PATH=$HOME_DIR/.local/bin:$NODE_DIR/bin:/usr/local/bin:/usr/bin:/bin
Environment=NPM_CONFIG_PREFIX=$HOME_DIR/.local
# Settings restarts ProjectBot to put a backup back. It ends, and systemd starts it again.
Environment=PB_STARTS_AGAIN=1
ExecStart=$NODE_DIR/bin/node --disable-warning=ExperimentalWarning dist/server/index.js
Restart=always
RestartSec=3
# It ends its bots and closes its database before it stops.
KillMode=mixed
TimeoutStopSec=60
UMask=0077
ProtectSystem=full

[Install]
WantedBy=multi-user.target
UNIT_END
install -m 755 "$APP.new/deploy/projectbot" /usr/local/bin/projectbot

systemctl daemon-reload
systemctl stop projectbot 2>/dev/null || true
rm -rf "$APP.old"
if [ -d "$APP" ]; then mv "$APP" "$APP.old"; fi
mv "$APP.new" "$APP"
systemctl enable -q projectbot
systemctl start projectbot

say 'Starting'
for _ in $(seq 60); do
  if curl -fs -o /dev/null "http://127.0.0.1:$PORT/api/health"; then
    rm -rf "$APP.old"
    projectbot status
    projectbot connect
    exit 0
  fi
  sleep 1
done
echo 'It does not answer. Its log says why:' >&2
journalctl -u projectbot -n 30 --no-pager >&2
[ ! -d "$APP.old" ] || echo "The version before is still in $APP.old." >&2
exit 1
