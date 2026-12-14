// ── Work the session runs on its own: plan, loop, delegations ──
// (The goal heads the composer; background commands sit by the run status.)

import { DelegationTray } from "./DelegationTray";
import { LoopBanner } from "./LoopBanner";
import { PlanCard } from "./PlanCard";

export function SessionWork() {
	return (
		<>
			<PlanCard />
			<LoopBanner />
			<DelegationTray />
		</>
	);
}
