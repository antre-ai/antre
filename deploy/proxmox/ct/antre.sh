#!/usr/bin/env bash
_CS_DEFAULT_URL="${_CS_DEFAULT_URL:-https://raw.githubusercontent.com/antre-ai/antre/main/deploy/proxmox}"
_cs_boot="${COMMUNITY_SCRIPTS_CORE_DIR:-$(dirname "${BASH_SOURCE[0]}")/../../core}/core/build.func"
source "$_cs_boot" 2>/dev/null || source <(curl -fsSL "${COMMUNITY_SCRIPTS_CORE_URL:-https://raw.githubusercontent.com/community-scripts/core/main}/core/build.func")

# Copyright (c) 2021-2026 community-scripts ORG
# Author: Fabien Penso (penso)
# License: MIT | https://github.com/community-scripts/ProxmoxVE/raw/main/LICENSE
# Source: https://github.com/antre-ai/antre

APP="Antre"
var_tags="${var_tags:-ai;coding}"
var_cpu="${var_cpu:-2}"
var_ram="${var_ram:-2048}"
var_disk="${var_disk:-20}"
var_os="${var_os:-debian}"
var_version="${var_version:-13}"
var_arm64="${var_arm64:-yes}"
var_unprivileged="${var_unprivileged:-1}"

header_info "$APP"
variables
color
catch_errors

function update_script() {
  header_info
  check_container_storage
  check_container_resources

  if [[ ! -f /usr/bin/antre ]]; then
    msg_error "No ${APP} Installation Found!"
    exit
  fi

  if check_for_gh_release "antre" "antre-ai/antre"; then
    msg_info "Stopping Service"
    systemctl stop antre
    msg_ok "Stopped Service"

    fetch_and_deploy_gh_release "antre" "antre-ai/antre" "binary"

    msg_info "Starting Service"
    systemctl start antre
    msg_ok "Started Service"
    msg_ok "Updated successfully!"
  fi
  exit
}

start
build_container
description

msg_ok "Completed successfully!\n"
echo -e "${CREATING}${GN}${APP} setup has been successfully initialized!${CL}"
echo -e "${INFO}${YW} Access it using the following URL:${CL}"
echo -e "${TAB}${GATEWAY}${BGN}https://${IP}:13131${CL}"

SETUP_CODE=""
for _ in $(seq 1 10); do
  SETUP_CODE=$(pct exec "$CTID" -- journalctl -u antre --no-pager 2>/dev/null | grep -oP 'setup code: \K\S+' | tail -1 || true)
  [[ -n "$SETUP_CODE" ]] && break
  sleep 2
done
if [[ -n "$SETUP_CODE" ]]; then
  echo -e "${INFO}${YW} Setup code: ${BGN}${SETUP_CODE}${CL}"
  echo -e "${INFO}${YW} Enter this code in the web UI to set your password${CL}"
fi

# The CA is generated on first start; a missing file must not fail the build.
CA_CERT=$(pct exec "$CTID" -- cat /etc/antre/certs/ca.pem 2>/dev/null || true)
if [[ -n "$CA_CERT" ]]; then
  echo ""
  echo -e "${INFO}${YW} To avoid browser warnings, install the CA certificate:${CL}"
  echo -e "${TAB}${GATEWAY}${BGN}http://${IP}:13132/certs/ca.pem${CL}"
  echo -e "${INFO}${YW} Or copy from the container:${CL}"
  echo -e "${TAB}pct exec ${CTID} -- cat /etc/antre/certs/ca.pem"
fi
