// ── Work the session runs on its own: plan, goal, background tasks ──

import { DelegationTray } from "./DelegationTray";
import { GoalBanner } from "./GoalBanner";
import { PlanCard } from "./PlanCard";

export function SessionWork() {
	return (
		<>
			<PlanCard />
			<GoalBanner />
			<DelegationTray />
		</>
	);
}
