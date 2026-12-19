// ── Plan card: the agent's steps, live ──────────────────────

import { useEffect, useState } from "preact/hooks";
import { Disclosure } from "../../components/ui/Disclosure";
import { useTranslation } from "../../i18n";
import { connected } from "../../signals";
import { sessionStore } from "../../stores/session-store";
import { completedSteps, refreshPlan, sessionPlan, watchPlan } from "./plan";
import { StepList } from "./StepList";

export function PlanCard() {
	const { t } = useTranslation("chat");
	const sessionKey = sessionStore.activeSessionKey.value;
	const plan = sessionPlan.value;
	// The next plan opens or not as the reader left this one.
	const [open, setOpen] = useState(true);
	useEffect(() => watchPlan(), []);
	const isConnected = connected.value;
	// A direct page load mounts this before the socket is up; refetch on (re)connect.
	useEffect(() => {
		if (isConnected) void refreshPlan(sessionKey);
	}, [sessionKey, isConnected]);
	if (!plan || plan.steps.length === 0) return null;
	const done = completedSteps(plan);
	return (
		<section className="agent-plan" aria-label={t("plan.title")} data-testid="plan-card">
			<Disclosure
				label={
					<>
						{t("plan.title")}
						<span className="agent-plan-progress">{t("plan.progress", { done, total: plan.steps.length })}</span>
					</>
				}
				defaultOpen={open}
				onToggle={setOpen}
			>
				{plan.explanation ? <p className="agent-plan-explanation">{plan.explanation}</p> : null}
				<StepList
					label={t("plan.title")}
					steps={plan.steps.map((step, index) => ({
						id: `${index}-${step.content}`,
						text: step.content,
						status: step.status,
					}))}
				/>
			</Disclosure>
		</section>
	);
}
