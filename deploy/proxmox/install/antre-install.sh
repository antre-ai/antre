#!/usr/bin/env bash

# Copyright (c) 2021-2026 community-scripts ORG
# Author: Fabien Penso (penso)
# License: MIT | https://github.com/community-scripts/ProxmoxVE/raw/main/LICENSE
# Source: https://github.com/antre-ai/antre

source /dev/stdin <<<"$FUNCTIONS_FILE_PATH"
color
verb_ip6
catch_errors
setting_up_container
network_check
update_os

msg_info "Installing Dependencies"
$STD apt install -y libgomp1
msg_ok "Installed Dependencies"

fetch_and_deploy_gh_release "antre" "antre-ai/antre" "binary"

# prompt_confirm answers "no" by itself in unattended mode or without a TTY.
if prompt_confirm "Install Docker for sandbox support?" "n"; then
  msg_info "Installing Docker"
  $STD sh <(curl -fsSL https://get.docker.com)
  msg_ok "Installed Docker"
fi

msg_info "Creating Service"
mkdir -p /etc/antre /var/lib/antre
cat <<EOT >/etc/systemd/system/antre.service
[Unit]
Description=Antre Agent Server
After=network-online.target
Wants=network-online.target
Documentation=https://github.com/antre-ai/antre

[Service]
Type=simple
ExecStart=/usr/bin/antre --bind 0.0.0.0 --port 13131 --config-dir /etc/antre --data-dir /var/lib/antre
Restart=on-failure
RestartSec=5
# SIGTERM goes to Antre only, which shuts down within 20 s; leftover child
# processes (MCP servers, shell tasks) are then killed instead of awaited.
KillMode=mixed
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOT
systemctl enable -q --now antre
msg_ok "Created Service"

motd_ssh
customize
cleanup_lxc
