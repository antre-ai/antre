import type { VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { Icon, type IconName } from "../../components/ui/Icon";
import { useTranslation } from "../../i18n";

interface TrayButtonProps {
	icon: IconName;
	/** Where its sentences are in the `chat` texts. */
	texts: "shellTasks" | "delegation";
	running: number;
	/** Those that failed among them included. */
	finished: number;
	failed: number;
	expanded: boolean;
	onToggle: () => void;
}

/** Counts the background work of a session next to the run status, and shows or hides its list. */
export function TrayButton({ icon, texts, running, finished, failed, expanded, onToggle }: TrayButtonProps): VNode {
	const { t } = useTranslation("chat");
	const onlyFailures = running === 0 && failed === finished;
	return (
		<Button
			variant="ghost"
			size="sm"
			longLabel="wrap"
			// Its text starts where the text of the thread does.
			className="-ms-2 text-start"
			icon={<Icon name={icon} size="sm" className={running > 0 ? "text-lantern" : undefined} />}
			iconEnd={expanded ? "chevron-down" : "chevron-right"}
			aria-expanded={expanded}
			onClick={onToggle}
		>
			{onlyFailures ? (
				<span className="text-state-error">{t(`${texts}.summaryFailed`, { count: failed })}</span>
			) : (
				<span>
					{running > 0 ? t(`${texts}.summaryRunning`, { count: running }) : t(`${texts}.summary`, { count: finished })}
					{failed > 0 ? (
						<>
							{" · "}
							<span className="text-state-error">{t(`${texts}.failedAmongThem`, { count: failed })}</span>
						</>
					) : null}
				</span>
			)}
		</Button>
	);
}
