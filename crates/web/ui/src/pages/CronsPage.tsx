// ── Crons page (Preact + Signals) ────────────────────────────

import type { VNode } from "preact";
import { render } from "preact";
import { CronJobDialog } from "./crons/CronJobDialog";
import { CronJobsPanel } from "./crons/CronJobsPanel";
import { editedJob, loadHeartbeatRuns, loadHeartbeatStatus, resetCrons } from "./crons/cron-store";
import { HeartbeatPanel } from "./crons/HeartbeatPanel";

let containerRef: HTMLElement | null = null;

function JobDialog(): VNode | null {
	const edited = editedJob.value;
	if (!edited) return null;
	return (
		<CronJobDialog
			job={edited === "new" ? null : edited}
			onClose={() => {
				editedJob.value = null;
			}}
		/>
	);
}

export function initCrons(container: HTMLElement, param?: string | null): void {
	containerRef = container;
	container.style.cssText = "padding:0;overflow:hidden;";
	resetCrons();
	loadHeartbeatRuns();
	loadHeartbeatStatus();
	render(
		<div className="flex-1 min-h-0 min-w-0 overflow-y-auto">
			{param === "heartbeat" ? <HeartbeatPanel /> : <CronJobsPanel />}
			<JobDialog />
		</div>,
		container,
	);
}

export function teardownCrons(): void {
	if (containerRef) render(null, containerRef);
	containerRef = null;
}
