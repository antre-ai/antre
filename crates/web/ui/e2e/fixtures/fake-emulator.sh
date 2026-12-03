#!/usr/bin/env bash
# Stand-in for the Android emulator binary in the previews E2E project.
if [ "${1:-}" = "-list-avds" ]; then
	echo "Pixel_E2E"
	echo "Small_E2E"
fi
