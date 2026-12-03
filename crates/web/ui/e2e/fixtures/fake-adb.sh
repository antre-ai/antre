#!/usr/bin/env bash
# Stand-in for adb in the previews E2E project: one running emulator with a
# 90x160 screen. Input commands are appended to $ANTRE_E2E_FAKE_ADB_LOG.
set -euo pipefail
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
log="${ANTRE_E2E_FAKE_ADB_LOG:-/dev/null}"

if [ "${1:-}" = "devices" ]; then
	printf 'List of devices attached\nemulator-5554          device product:sdk_gphone64 model:sdk_gphone64 transport_id:1\n\n'
	exit 0
fi
[ "${1:-}" = "-s" ] && shift 2
case "${1:-}" in
	emu)
		[ "${2:-}" = "avd" ] && printf 'Pixel_E2E\r\nOK\r\n'
		;;
	exec-out)
		cat "${here}/fake-screen.png"
		;;
	shell)
		shift
		if [ "$*" = "wm size" ]; then
			echo "Physical size: 90x160"
		else
			echo "$*" >>"${log}"
		fi
		;;
	*)
		echo "$*" >>"${log}"
		;;
esac
