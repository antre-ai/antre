// ── Queued messages tray ────────────────────────────────────

import { useLayoutEffect, useState } from "preact/hooks";
import { useTranslation } from "../../i18n";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { applyQueueMode, editQueued, type QueuedEntry, queuedForSession, queuedMessages, removeQueued } from "./queue";
import { shortcutText } from "./shortcut-keys";

function QueuedItem({ entry, first }: { entry: QueuedEntry; first: boolean }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const act = async (action: () => Promise<boolean>, failure: string) => {
		setBusy(true);
		const ok = await action();
		setBusy(false);
		if (!ok) showToast(failure, "error");
	};
	const label = entry.steering
		? t("queue.steering")
		: entry.reason === "recovering"
			? t("queue.reasonRecovering")
			: entry.reason === "quota_wait"
				? t("queue.reasonQuota")
				: first
					? t("queue.next")
					: t("queue.queued");
	const locked = busy || !!entry.steering;
	return (
		<div
			className="an-queue__item queued"
			data-queued-seq={entry.seq}
			data-steering={entry.steering ? "true" : undefined}
			data-wait-reason={entry.reason}
			title={first && !entry.steering ? t("queue.reasonActiveRun") : undefined}
		>
			<span className="an-i an-i-clock an-i--sm queued-icon" aria-hidden="true" />
			<div className="queued-text an-grow">{entry.text}</div>
			<span className="queued-label">{label}</span>
			<button
				type="button"
				className="an-btn an-btn--ghost an-btn--sm queued-action"
				disabled={locked}
				title={first ? `${t("queue.steerTitle")} (${shortcutText("steerQueued")})` : t("queue.steerTitle")}
				onClick={() => void act(() => applyQueueMode(entry, "steer"), t("queue.steerFailed"))}
			>
				{t("queue.steer")}
			</button>
			<button
				type="button"
				className="an-btn an-btn--ghost an-btn--sm queued-action"
				disabled={locked}
				title={first ? `${t("queue.sendNowTitle")} (${shortcutText("sendQueuedNow")})` : t("queue.sendNowTitle")}
				onClick={() => void act(() => applyQueueMode(entry, "now"), t("queue.sendNowFailed"))}
			>
				{t("queue.sendNow")}
			</button>
			<button
				type="button"
				className="an-btn an-btn--ghost an-btn--sm an-btn--icon queued-action"
				disabled={locked}
				title={t("queue.editTitle")}
				aria-label={t("queue.edit")}
				onClick={() => void act(() => editQueued(entry), t("queue.editFailed"))}
			>
				<span className="an-i an-i-edit an-i--sm" aria-hidden="true" />
			</button>
			<button
				type="button"
				className="an-btn an-btn--ghost an-btn--sm an-btn--icon an-icon-btn--danger queued-cancel"
				disabled={locked}
				title={t("queue.remove")}
				aria-label={t("queue.remove")}
				onClick={() => void act(() => removeQueued(entry), t("queue.removeFailed"))}
			>
				<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
			</button>
		</div>
	);
}

interface QueueTrayProps {
	host: HTMLElement;
}

export function QueueTray({ host }: QueueTrayProps) {
	void queuedMessages.value;
	const entries = queuedForSession(sessionStore.activeSessionKey.value);
	const firstActionable = entries.find((entry) => !entry.steering);
	useLayoutEffect(() => {
		host.classList.toggle("hidden", entries.length === 0);
	}, [entries.length, host]);
	return (
		<>
			{entries.map((entry) => (
				<QueuedItem key={entry.seq} entry={entry} first={entry === firstActionable} />
			))}
		</>
	);
}
