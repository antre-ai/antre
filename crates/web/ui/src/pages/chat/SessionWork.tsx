// ── Work the session runs on its own: plan, goal, loop, background tasks ──

import { DelegationTray } from "./DelegationTray";
import { GoalBanner } from "./GoalBanner";
import { LoopBanner } from "./LoopBanner";
import { PlanCard } from "./PlanCard";
import { ShellTaskTray } from "./ShellTaskTray";

export function SessionWork() {
	return (
		<>
			<PlanCard />
			<GoalBanner />
			<LoopBanner />
			<DelegationTray />
			<ShellTaskTray />
		</>
	);
}
