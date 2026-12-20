// ── Queued messages tray ────────────────────────────────────

import { useRef, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { classNames } from "../../components/ui/class-names";
import { useNarrow } from "../../components/ui/hooks";
import { Icon } from "../../components/ui/Icon";
import { IconButton } from "../../components/ui/IconButton";
import { cutTipAttributes } from "../../components/ui/Tooltip";
import { useTranslation } from "../../i18n";
import { withReason } from "../../refusal";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { keepFocusAfter } from "./keep-focus-after";
import { applyQueueMode, editQueued, type QueuedEntry, queuedForSession, removeQueued } from "./queue";
import { shortcutText } from "./shortcut-keys";
import { truncateText } from "./transcript/tools/shared";

/** Enough to know the message, which can be pages long. */
const NAME_LENGTH = 80;

/** Under this width the state and two of the buttons go under the message. */
const ROOM_FOR_ONE_LINE = 700;

/** The button that stands where the focus is, once a message has left the queue: the same one, of the next message. */
function nextInQueue(): () => HTMLElement | undefined {
	const rows = (): Element[] => [...document.querySelectorAll("#queuedMessages .queued")];
	const buttons = (row?: Element): HTMLButtonElement[] => [...(row?.querySelectorAll("button") ?? [])];
	const focused = document.activeElement as HTMLButtonElement;
	const index = rows().findIndex((row) => row.contains(focused));
	const place = buttons(rows()[index]).indexOf(focused);
	return () => {
		const left = buttons(rows().at(Math.min(index, rows().length - 1)));
		return left[place]?.disabled ? left.find((button) => !button.disabled) : left[place];
	};
}

/** The focus goes on to the next message, which a held Enter would remove or send too. */
function ignoreHeldEnter(e: KeyboardEvent): void {
	if (e.key === "Enter" && e.repeat) e.preventDefault();
}

function QueuedItem({ entry, first }: { entry: QueuedEntry; first: boolean }) {
	const { t } = useTranslation("chat");
	const [busy, setBusy] = useState(false);
	const act = async (action: () => Promise<void>, failed: string) => {
		const next = nextInQueue();
		setBusy(true);
		try {
			await keepFocusAfter(() => action().finally(() => setBusy(false)), next);
		} catch (cause) {
			// A message handed to the reply can only be taken back until the agent reads it.
			showToast(entry.steering ? t("queue.alreadyRead") : withReason(failed, cause), "error");
		}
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
		// Its name says which message the buttons are for.
		// biome-ignore lint/a11y/useSemanticElements: a <fieldset> cannot be laid out like the row.
		<div
			role="group"
			aria-label={truncateText(entry.text, NAME_LENGTH).text}
			className="an-queue__item queued"
			data-queued-seq={entry.seq}
			data-steering={entry.steering ? "true" : undefined}
			data-wait-reason={entry.reason}
		>
			<Icon name="clock" className="queued-icon" />
			<div className="queued-text min-w-0 grow" {...cutTipAttributes(entry.text)}>
				{entry.text}
			</div>
			<Badge
				size="sm"
				tone={entry.steering ? "agent" : isStuck ? "warn" : "neutral"}
				title={first ? t("queue.reasonActiveRun") : undefined}
				className="queued-label"
			>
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
	const { t } = useTranslation("chat");
	const entries = queuedForSession(sessionStore.activeSessionKey.value);
	const tray = useRef<HTMLUListElement>(null);
	const isNarrow = useNarrow(tray, ROOM_FOR_ONE_LINE);
	const firstActionable = entries.find((entry) => !entry.steering);
	if (entries.length === 0) return null;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: it only drops a repeated key of its own buttons.
		<ul
			ref={tray}
			id="queuedMessages"
			aria-label={t("queue.label")}
			className={classNames("queued-tray an-queue", isNarrow && "is-narrow")}
			onKeyDown={ignoreHeldEnter}
		>
			{entries.map((entry) => (
				<li key={entry.seq}>
					<QueuedItem entry={entry} first={entry === firstActionable} />
				</li>
			))}
		</ul>
	);
}
