// ── Work the session runs on its own: plan, loop, background tasks ──
// (The goal sits in the composer's header: GoalBanner.)

import { DelegationTray } from "./DelegationTray";
import { LoopBanner } from "./LoopBanner";
import { PlanCard } from "./PlanCard";
import { ShellTaskTray } from "./ShellTaskTray";

export function SessionWork() {
	return (
		<>
			<PlanCard />
			<LoopBanner />
			<DelegationTray />
			<ShellTaskTray />
		</>
	);
}
