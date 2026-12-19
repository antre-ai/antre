// ── Steps the agent follows: its plan, its tasks ────────────

import { Icon } from "../../components/ui/Icon";
import { useTranslation } from "../../i18n";

export interface Step {
	id: string;
	text: string;
	status: "pending" | "in_progress" | "completed";
}

export function StepList({ steps, label }: { steps: Step[]; label: string }) {
	const { t } = useTranslation("chat");
	return (
		<ol className="step-list" aria-label={label}>
			{steps.map(({ id, text, status }) => (
				<li key={id} data-status={status}>
					<span className="step-mark">{status === "completed" ? <Icon name="check" size="sm" /> : null}</span>
					<span className="sr-only">{t(`plan.status.${status}`)}</span>
					<span className="step-text">{text}</span>
				</li>
			))}
		</ol>
	);
}
