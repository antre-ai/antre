// ── Pending approvals for the active session ────────────────
//
// Pinned above the composer so a request stays visible however far the
// transcript scrolls. Enter allows once, A always allows (adding the chosen
// entry to tools.exec.allowlist), Esc denies the first request (when the
// composer holds no text). Nothing typed in the composer or any other field
// allows a command, and Enter on a focused control is that control's own.

import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { RadioGroup } from "../../components/ui/Checkbox";
import { ChipButton } from "../../components/ui/Chip";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { useTranslation } from "../../i18n";
import { switchSession } from "../../sessions";
import {
	type ApprovalChoice,
	approvalsForSession,
	chooseAlwaysEntry,
	type PendingApproval,
	pendingApprovals,
	resolvePendingApproval,
} from "../../stores/approval-store";
import { sessionStore } from "../../stores/session-store";
import { useNow } from "./use-now";

function secondsLeft(expiresAtMs: number, now: number): number | null {
	if (!expiresAtMs) return null;
	return Math.max(0, Math.ceil((expiresAtMs - now) / 1000));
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
	const entry = approval.alwaysEntry;
	return (
		<Card
			active
			icon="shield"
			title={t("approvals.requires")}
			className="approval-card"
			id={`approval-${approval.requestId}`}
			data-request-id={approval.requestId}
			aria-label={t("approvals.region")}
			footer={
				<>
					<span className="approval-countdown">
						{expired ? t("approvals.expired") : left === null ? "" : t("approvals.secondsLeft", { count: left })}
					</span>
					<Button
						disabled={disabled}
						onClick={() => choose("deny")}
						title={primary ? t("approvals.denyKey") : t("approvals.deny")}
					>
						{t("approvals.deny")}
					</Button>
					{entry ? (
						<Button
							disabled={disabled}
							onClick={() => choose("always")}
							title={primary ? t("approvals.alwaysAllowKey", { entry }) : t("approvals.alwaysAllowTitle", { entry })}
						>
							{t("approvals.alwaysAllow")}
						</Button>
					) : null}
					<Button
						variant="primary"
						disabled={disabled}
						onClick={() => choose("once")}
						title={primary ? t("approvals.allowOnceKey") : t("approvals.allowOnce")}
					>
						{t("approvals.allowOnce")}
					</Button>
				</>
			}
		>
			<CodeBlock
				label={t("shellTasks.command")}
				text={approval.command}
				wrap
				copy={false}
				className="approval-cmd max-h-[30dvh]"
			/>
			{approval.reason ? (
				<Notice compact tone="warn" className="approval-reason">
					{t("permissions.flagged", { reason: approval.reason })}
				</Notice>
			) : null}
			<AlwaysScope approval={approval} disabled={disabled} />
			{approval.error ? <FormMessage error={approval.error} /> : null}
		</Card>
	);
}

interface AlwaysScopeProps {
	approval: PendingApproval;
	disabled: boolean;
}

/** Which allowlist entry "Always allow" stores, when wider patterns are offered. */
function AlwaysScope({ approval, disabled }: AlwaysScopeProps) {
	const { t } = useTranslation("chat");
	const { alwaysOptions, alwaysEntry } = approval;
	if (alwaysOptions.length < 2) return null;
	return (
		<RadioGroup
			inline
			label={t("approvals.alwaysScope")}
			value={alwaysEntry ?? alwaysOptions[0]}
			onChange={(option) => chooseAlwaysEntry(approval.requestId, option)}
			disabled={disabled}
			options={alwaysOptions.map((option, index) => ({
				value: option,
				label: index === 0 ? t("approvals.alwaysExact") : <code className="an-mono">{option}</code>,
			}))}
		/>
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
	if (e.shiftKey) return null;
	const focused = e.target instanceof Element ? e.target : null;
	if (e.key === "Escape") return isTypingTarget(focused) || focused?.closest(KEY_FORWARDERS) ? null : "deny";
	// A held key outlives the request it answered and would allow the next one.
	if (e.repeat) return null;
	const control = focused?.closest(CONTROLS);
	if (e.key === "Enter") return control ? null : "once";
	if (e.key !== "a" && e.key !== "A") return null;
	return approval.alwaysEntry && (!control || control.matches(CLICK_CONTROLS)) ? "always" : null;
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
		<div className="approval-dock composer-dock" aria-live="polite">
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
		<ChipButton
			look="warn"
			icon="lock"
			label={label}
			title={t("approvals.waitingElsewhere", { label })}
			data-testid="approvals-badge"
			onClick={() => switchSession(target)}
		>
			{elsewhere.length}
		</ChipButton>
	);
}
