// ── Work the session runs on its own: plan, goal, background tasks ──

import { DelegationTray } from "./DelegationTray";
import { GoalBanner } from "./GoalBanner";
import { PlanCard } from "./PlanCard";
import { ShellTaskTray } from "./ShellTaskTray";

export function SessionWork() {
	return (
		<>
			<PlanCard />
			<GoalBanner />
			<DelegationTray />
			<ShellTaskTray />
		</>
	);
}
