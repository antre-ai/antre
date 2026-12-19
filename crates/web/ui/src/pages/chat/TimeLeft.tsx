import type { VNode } from "preact";
import { formatDuration } from "../../format";
import { useTranslation } from "../../i18n";

interface TimeLeftProps {
	expiresAtMs: number | null | undefined;
	now: number;
}

/** How long a request can still be answered. A timer, so that screen readers do not read every second. */
export function TimeLeft({ expiresAtMs, now }: TimeLeftProps): VNode {
	const { t } = useTranslation("chat");
	const seconds = expiresAtMs ? Math.ceil((expiresAtMs - now) / 1000) : null;
	return (
		<span role="timer" className="approval-countdown">
			{seconds === null
				? null
				: seconds > 0
					? t("questions.timeLeft", { time: formatDuration(seconds * 1000) })
					: t("questions.expired")}
		</span>
	);
}
