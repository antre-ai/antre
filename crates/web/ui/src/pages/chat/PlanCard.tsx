// ── Plan card: the agent's steps, live ──────────────────────

import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../../i18n";
import { sessionStore } from "../../stores/session-store";
import { completedSteps, type PlanStep, refreshPlan, sessionPlan, watchPlan } from "./plan";

function StepRow({ step }: { step: PlanStep }) {
	const { t } = useTranslation("chat");
	const mark = step.status === "completed" ? "✓" : step.status === "in_progress" ? "●" : "○";
	return (
		<li className={`plan-step plan-step-${step.status}`} data-status={step.status}>
			<span className="plan-step-mark" aria-hidden="true">
				{mark}
			</span>
			<span className="sr-only">{t(`plan.status.${step.status}`)}</span>
			<span className="plan-step-text">{step.content}</span>
		</li>
	);
}

export function PlanCard() {
	const { t } = useTranslation("chat");
	const sessionKey = sessionStore.activeSessionKey.value;
	const plan = sessionPlan.value;
	const [collapsed, setCollapsed] = useState(false);
	useEffect(() => watchPlan(), []);
	useEffect(() => {
		void refreshPlan(sessionKey);
	}, [sessionKey]);
	if (!plan || plan.steps.length === 0) return null;
	const done = completedSteps(plan);
	return (
		<div className="plan-card" data-testid="plan-card">
			<button type="button" className="plan-header" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
				<span>{t("plan.title")}</span>
				<span className="plan-progress">{t("plan.progress", { done, total: plan.steps.length })}</span>
			</button>
			{collapsed ? null : (
				<>
					{plan.explanation ? <div className="plan-explanation">{plan.explanation}</div> : null}
					<ol className="plan-steps">
						{plan.steps.map((step, index) => (
							<StepRow key={`${index}-${step.content}`} step={step} />
						))}
					</ol>
				</>
			)}
		</div>
	);
}
