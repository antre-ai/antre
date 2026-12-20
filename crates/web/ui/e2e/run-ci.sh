#!/usr/bin/env bash
set -euo pipefail

SHARDS="${ANTRE_E2E_SHARDS:-4}"
# Several CI runners can split one run: runner N of M takes default-project
# shards N*SHARDS-SHARDS+1..N*SHARDS of M*SHARDS, and every M-th special project.
RUNNER_INDEX="${ANTRE_E2E_RUNNER_INDEX:-1}"
RUNNER_TOTAL="${ANTRE_E2E_RUNNER_TOTAL:-1}"
TOTAL_SHARDS=$((SHARDS * RUNNER_TOTAL))
PIDS=()
HEARTBEAT_PID=""

start_heartbeat() {
	(
		while true; do
			sleep 60
			printf 'E2E still running at %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
		done
	) &
	HEARTBEAT_PID="$!"
}

stop_heartbeat() {
	if [ -n "${HEARTBEAT_PID}" ]; then
		kill "${HEARTBEAT_PID}" 2>/dev/null || true
		wait "${HEARTBEAT_PID}" 2>/dev/null || true
	fi
}

trap stop_heartbeat EXIT
start_heartbeat

for local_shard in $(seq 1 "${SHARDS}"); do
	shard=$(((RUNNER_INDEX - 1) * SHARDS + local_shard))
	(
		export CI=true
		export ANTRE_E2E_ONLY_PROJECT=default
		export ANTRE_E2E_PROCESS_SHARD_INDEX="${shard}"
		export ANTRE_E2E_PROCESS_SHARD_TOTAL="${TOTAL_SHARDS}"
		export ANTRE_E2E_PORT=0
		export PLAYWRIGHT_HTML_OUTPUT_DIR="playwright-report/default-${shard}"
		npx playwright test --project=default --output="test-results/default-${shard}"
	) &
	PIDS+=("$!")
done

STATUS=0
for pid in "${PIDS[@]}"; do
	if ! wait "${pid}"; then
		STATUS=1
	fi
done

SPECIAL_PROJECTS=(
	agents
	auth
	onboarding
	onboarding-auth
	device-pairing
	previews
	oauth
	onboarding-anthropic
)

if [ -n "${ANTRE_E2E_OPENAI_API_KEY:-${OPENAI_API_KEY:-}}" ]; then
	SPECIAL_PROJECTS+=(openai-live)
fi

if [ "${ANTRE_E2E_OLLAMA_QWEN_LIVE:-}" = "1" ]; then
	SPECIAL_PROJECTS+=(ollama-qwen-live)
fi

for project_index in "${!SPECIAL_PROJECTS[@]}"; do
	if ((project_index % RUNNER_TOTAL != RUNNER_INDEX - 1)); then
		continue
	fi
	project="${SPECIAL_PROJECTS[${project_index}]}"
	(
		export CI=true
		export ANTRE_E2E_ONLY_PROJECT="${project}"
		export ANTRE_E2E_SKIP_DEFAULT_PROJECTS=1
		export PLAYWRIGHT_HTML_OUTPUT_DIR="playwright-report/${project}"
		npx playwright test --project="${project}" --output="test-results/${project}"
	) &
	PIDS+=("$!")
done

for pid in "${PIDS[@]:${SHARDS}}"; do
	if ! wait "${pid}"; then
		STATUS=1
	fi
done

# The gallery of the components needs no gateway. Alone, because its checks have short timeouts.
if ((RUNNER_INDEX == 1)); then
	CI=true npm run e2e:gallery -- --output=test-results/gallery || STATUS=1
fi

exit "${STATUS}"
