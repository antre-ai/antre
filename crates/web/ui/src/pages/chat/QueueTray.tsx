// ── Queued messages tray ────────────────────────────────────

import { useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Icon } from "../../components/ui/Icon";
import { IconButton } from "../../components/ui/IconButton";
import { useTranslation } from "../../i18n";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { applyQueueMode, editQueued, type QueuedEntry, queuedForSession, removeQueued } from "./queue";
import { shortcutText } from "./shortcut-keys";

function QueuedItem({ entry, first }: { entry: QueuedEntry; first: boolean }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const act = async (action: () => Promise<boolean>, failure: string) => {
		setBusy(true);
		const ok = await action();
		setBusy(false);
		// A message handed to the reply can only be taken back until the agent reads it.
		if (!ok) showToast(entry.steering ? t("queue.alreadyRead") : failure, "error");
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
	const isStuck = !entry.steering && (entry.reason === "recovering" || entry.reason === "quota_wait");
	const locked = busy || !!entry.steering;
	return (
		<div
			className="an-queue__item queued"
			data-queued-seq={entry.seq}
			data-steering={entry.steering ? "true" : undefined}
			data-wait-reason={entry.reason}
			title={first && !entry.steering ? t("queue.reasonActiveRun") : undefined}
		>
			<Icon name="clock" className="queued-icon" />
			<div className="queued-text an-grow">{entry.text}</div>
			<Badge size="sm" tone={entry.steering ? "agent" : isStuck ? "warn" : "neutral"} className="queued-label">
				{label}
			</Badge>
			<div className="queued-actions">
				<Button
					variant="ghost"
					size="sm"
					disabled={locked}
					title={first ? `${t("queue.steerTitle")} (${shortcutText("steerQueued")})` : t("queue.steerTitle")}
					onClick={() => void act(() => applyQueueMode(entry, "steer"), t("queue.steerFailed"))}
				>
					{t("queue.steer")}
				</Button>
				<Button
					variant="ghost"
					size="sm"
					disabled={locked}
					title={first ? `${t("queue.sendNowTitle")} (${shortcutText("sendQueuedNow")})` : t("queue.sendNowTitle")}
					onClick={() => void act(() => applyQueueMode(entry, "now"), t("queue.sendNowFailed"))}
				>
					{t("queue.sendNow")}
				</Button>
			</div>
			<IconButton
				icon="edit"
				label={t("queue.edit")}
				title={t("queue.editTitle")}
				disabled={busy}
				onClick={() => void act(() => editQueued(entry), t("queue.editFailed"))}
			/>
			<IconButton
				icon="x"
				tone="danger"
				label={t("queue.remove")}
				disabled={busy}
				onClick={() => void act(() => removeQueued(entry), t("queue.removeFailed"))}
			/>
		</div>
	);
}

export function QueueTray() {
	const entries = queuedForSession(sessionStore.activeSessionKey.value);
	const firstActionable = entries.find((entry) => !entry.steering);
	if (entries.length === 0) return null;
	return (
		<div id="queuedMessages" className="queued-tray an-queue">
			{entries.map((entry) => (
				<QueuedItem key={entry.seq} entry={entry} first={entry === firstActionable} />
			))}
		</div>
	);
}
