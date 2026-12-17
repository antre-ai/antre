// ── Work the session runs on its own: plan, loop ────────────
// (The goal heads the composer; background commands and tasks sit by the
// run status in the thread.)

import { LoopBanner } from "./LoopBanner";
import { PlanCard } from "./PlanCard";

export function SessionWork() {
	return (
		<>
			<PlanCard />
			<LoopBanner />
		</>
	);
}
