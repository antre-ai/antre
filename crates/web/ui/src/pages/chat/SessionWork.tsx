// ── Work the session runs on its own: its goal and background tasks ──

import { DelegationTray } from "./DelegationTray";
import { GoalBanner } from "./GoalBanner";

export function SessionWork() {
	return (
		<>
			<GoalBanner />
			<DelegationTray />
		</>
	);
}
