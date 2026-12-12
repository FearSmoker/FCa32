#!/usr/bin/env bash
set -euo pipefail

account=$(id -un)
base="$HOME/fca32-releases"
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

if [[ ! "$account" =~ ^[a-z_][a-z0-9_-]*$ || "$account" == root ||
      "$HOME" != "/home/$account" || $(systemctl show -p User --value fca32.service) != "$account" ]]; then
  printf 'Run this as the regular Azure user that owns fca32.service.\n' >&2
  exit 1
fi
[[ -f "$HOME/fca32/backend/src/app.mjs" && -f "$HOME/fca32/frontend/dist/index.html" ]]
[[ -f "$script_dir/deploy.sh" && -f "$script_dir/../../backend/scripts/fetch-catalogs.mjs" ]]

install -d -m 0700 "$base" "$base/releases"
if [[ ! -L "$base/current" ]]; then
  ln -s -- "$HOME/fca32" "$base/current"
fi
[[ -f "$base/current/backend/src/app.mjs" ]]

policy=$(mktemp)
trap 'rm -f -- "$policy"' EXIT
printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl restart fca32.service\n' "$account" > "$policy"
sudo visudo -cf "$policy"
sudo install -m 0440 "$policy" /etc/sudoers.d/fca32-deploy
sudo install -d /usr/local/libexec /etc/systemd/system/fca32.service.d
sudo install -m 0755 "$script_dir/deploy.sh" /usr/local/libexec/fca32-deploy
sudo install -m 0644 "$script_dir/../../backend/scripts/fetch-catalogs.mjs" /usr/local/libexec/fca32-fetch-catalogs.mjs

sudo tee /etc/systemd/system/fca32.service.d/deploy.conf >/dev/null <<EOF
[Service]
WorkingDirectory=$base/current/backend
NoNewPrivileges=true
EOF

sudo tee /etc/systemd/system/fca32-deploy.service >/dev/null <<EOF
[Unit]
Description=Deploy a tested FCa32 release from GitHub
After=network-online.target caddy.service
Wants=network-online.target

[Service]
Type=oneshot
User=$account
ExecStart=/usr/local/libexec/fca32-deploy
TimeoutStartSec=18min
TimeoutStopSec=30s
EOF

sudo tee /etc/systemd/system/fca32-deploy.timer >/dev/null <<'EOF'
[Unit]
Description=Check GitHub for tested FCa32 releases

[Timer]
OnBootSec=30s
OnUnitInactiveSec=60s
Unit=fca32-deploy.service

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now fca32-deploy.timer
printf 'FCa32 deployment timer is enabled.\n'
