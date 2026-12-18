// ── Pending approvals for the active session ────────────────
//
// Pinned above the composer so a request stays visible however far the
// transcript scrolls. Enter allows once, A always allows (adding the chosen
// entry to tools.exec.allowlist), Esc denies the first request (when the
// composer holds no text). Enter on a focused control is that control's own.

import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../../i18n";
import { switchSession } from "../../sessions";
import * as S from "../../state";
import {
	type ApprovalChoice,
	approvalsForSession,
	chooseAlwaysEntry,
	type PendingApproval,
	pendingApprovals,
	resolvePendingApproval,
} from "../../stores/approval-store";
import { sessionStore } from "../../stores/session-store";

function secondsLeft(expiresAtMs: number, now: number): number | null {
	if (!expiresAtMs) return null;
	return Math.max(0, Math.ceil((expiresAtMs - now) / 1000));
}

function useNow(active: boolean): number {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (!active) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [active]);
	return now;
}

interface ApprovalCardProps {
	approval: PendingApproval;
	now: number;
	primary: boolean;
}

function ApprovalCard({ approval, now, primary }: ApprovalCardProps) {
	const { t } = useTranslation("chat");
	const left = secondsLeft(approval.expiresAtMs, now);
	const expired = left === 0;
	const disabled = approval.resolving || expired;
	const choose = (choice: ApprovalChoice) => void resolvePendingApproval(approval.requestId, choice);
	return (
		<section
			className={`msg approval-card${expired ? " approval-expired" : ""}`}
			id={`approval-${approval.requestId}`}
			data-request-id={approval.requestId}
			aria-label={t("approvals.region")}
		>
			<div className="approval-label">{t("approvals.requires")}</div>
			<code className="approval-cmd">{approval.command}</code>
			{approval.reason ? (
				<div className="approval-reason text-xs text-state-warn">
					{t("permissions.flagged", { reason: approval.reason })}
				</div>
			) : null}
			<div className="approval-btns">
				<button
					type="button"
					className="approval-btn approval-allow"
					disabled={disabled}
					onClick={() => choose("once")}
					title={primary ? t("approvals.allowOnceKey") : t("approvals.allowOnce")}
				>
					{t("approvals.allowOnce")}
				</button>
				{approval.alwaysEntry ? (
					<button
						type="button"
						className="approval-btn approval-always"
						disabled={disabled}
						onClick={() => choose("always")}
						title={
							primary
								? t("approvals.alwaysAllowKey", { entry: approval.alwaysEntry })
								: t("approvals.alwaysAllowTitle", { entry: approval.alwaysEntry })
						}
					>
						{t("approvals.alwaysAllow")}
					</button>
				) : null}
				<button
					type="button"
					className="approval-btn approval-deny"
					disabled={disabled}
					onClick={() => choose("deny")}
					title={primary ? t("approvals.denyKey") : t("approvals.deny")}
				>
					{t("approvals.deny")}
				</button>
			</div>
			<AlwaysScope approval={approval} disabled={disabled} />
			<div className="approval-countdown">
				{expired ? t("approvals.expired") : left === null ? "" : t("approvals.secondsLeft", { count: left })}
			</div>
			{approval.error ? <div className="approval-status text-state-error">{approval.error}</div> : null}
		</section>
	);
}

interface AlwaysScopeProps {
	approval: PendingApproval;
	disabled: boolean;
}

/** Which allowlist entry "Always allow" stores, when wider patterns are offered. */
function AlwaysScope({ approval, disabled }: AlwaysScopeProps) {
	const { t } = useTranslation("chat");
	if (approval.alwaysOptions.length < 2) return null;
	return (
		<fieldset className="approval-scope flex flex-wrap items-center gap-x-3 gap-y-1 text-xs mt-1 border-0 p-0">
			<legend className="text-[var(--muted)] float-left mr-2">{t("approvals.alwaysScope")}</legend>
			{approval.alwaysOptions.map((option, index) => (
				<label key={option} className="inline-flex items-center gap-1 cursor-pointer">
					<input
						type="radio"
						name={`approval-scope-${approval.requestId}`}
						value={option}
						checked={approval.alwaysEntry === option}
						disabled={disabled}
						onChange={() => chooseAlwaysEntry(approval.requestId, option)}
					/>
					{index === 0 ? <span>{t("approvals.alwaysExact")}</span> : <code>{option}</code>}
				</label>
			))}
		</fieldset>
	);
}

function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
		return target.value.trim().length > 0;
	}
	return target.isContentEditable;
}

/** What can hold the focus and read keys. A region focused only to be scrolled is not listed. */
const CONTROLS = "a, button, input, select, textarea, summary, audio, video, [contenteditable], [tabindex]";
/** Controls that a letter does nothing to. */
const CLICK_CONTROLS = "a, button, summary";
/** Panes that send every key to a shell, a browser or a device. */
const KEY_FORWARDERS = ".xterm, .side-browser__frame.is-controlled, .side-screen__frame.is-controlled";

function choiceForKey(e: KeyboardEvent, approval: PendingApproval): ApprovalChoice | null {
	if (e.shiftKey || isTypingTarget(e.target)) return null;
	const focused = e.target instanceof Element ? e.target : null;
	if (e.key === "Escape") return focused?.closest(KEY_FORWARDERS) ? null : "deny";
	// A held key outlives the request it answered and would allow the next one.
	if (e.repeat) return null;
	const control = focused?.closest(CONTROLS);
	const onPage = !control || control === S.chatInput;
	if (e.key === "Enter") return onPage ? "once" : null;
	if (e.key !== "a" && e.key !== "A") return null;
	return approval.alwaysEntry && (onPage || control.matches(CLICK_CONTROLS)) ? "always" : null;
}

/** Keyboard shortcut handling for the first pending approval. Returns true when handled. */
export function handleApprovalShortcut(e: KeyboardEvent): boolean {
	if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;
	const first = approvalsForSession(sessionStore.activeSessionKey.value)[0];
	if (!first || first.resolving) return false;
	const choice = choiceForKey(e, first);
	if (!choice) return false;
	e.preventDefault();
	e.stopPropagation();
	void resolvePendingApproval(first.requestId, choice);
	return true;
}

export function ApprovalDock() {
	const activeKey = sessionStore.activeSessionKey.value;
	// Read the signal so the dock re-renders on store changes.
	void pendingApprovals.value;
	const approvals = approvalsForSession(activeKey);
	const now = useNow(approvals.length > 0);
	if (approvals.length === 0) return null;
	return (
		<div className="approval-dock flex flex-col gap-2 px-4 pt-2" aria-live="polite">
			{approvals.map((approval, index) => (
				<ApprovalCard key={approval.requestId} approval={approval} now={now} primary={index === 0} />
			))}
		</div>
	);
}

/** Toolbar badge counting approvals waiting in other sessions. */
export function ApprovalsBadge() {
	const { t } = useTranslation("chat");
	const activeKey = sessionStore.activeSessionKey.value;
	const elsewhere = pendingApprovals.value.filter((a) => a.sessionKey && a.sessionKey !== activeKey);
	if (elsewhere.length === 0) return null;
	const target = elsewhere[0].sessionKey as string;
	const label = t("approvals.waiting", { count: elsewhere.length });
	return (
		<button
			type="button"
			className="approvals-badge text-xs border border-state-warn text-state-warn px-2 py-1 rounded-md bg-transparent cursor-pointer inline-flex items-center gap-1"
			title={t("approvals.waitingElsewhere", { label })}
			aria-label={label}
			onClick={() => switchSession(target)}
		>
			<span className="icon icon-md icon-lock shrink-0" />
			<span>{elsewhere.length}</span>
		</button>
	);
}
