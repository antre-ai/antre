// ── Session header chip: branch, pull request and checks ────

import { useEffect } from "preact/hooks";
import { Badge, StatusDot } from "../../../../components/ui/Badge";
import { ChipButton } from "../../../../components/ui/Chip";
import { Icon } from "../../../../components/ui/Icon";
import type { MenuItem } from "../../../../components/ui/Menu";
import { onEvent } from "../../../../events";
import { t as translate, useTranslation } from "../../../../i18n";
import { connected } from "../../../../signals";
import { activeSessionKey } from "../../../../stores/session-store";
import { WsEventName } from "../../../../types/ws-events";
import { openPane } from "../store";
import { gitPulls, gitRepos, refreshPull, refreshStatus, showGit } from "./api";
import { CHECK_ICONS, CHECK_TONES, PULL_TONES } from "./states";

const CHANGES_PANE = "core/pane.changes";
/** Checks still running are polled this often while the page is visible. */
const CHECKS_POLL_MS = 60_000;

function quietly(promise: Promise<unknown>): void {
	promise.catch(() => undefined);
}

function stateText(sessionKey: string): string {
	const { pr: pull, checks } = gitPulls.value[sessionKey] ?? {};
	return [
		gitRepos.value[sessionKey]?.branch ?? translate("git:detached"),
		pull ? `#${pull.number} ${translate(`git:pr_${pull.state}`)}` : null,
		checks ? translate(`git:checks_${checks.state}`) : null,
	]
		.filter(Boolean)
		.join(" · ");
}

function openChanges(sessionKey: string): void {
	showGit(sessionKey);
	openPane(CHANGES_PANE);
}

/** The same in the menu of the session, where the header has no room. */
export function changesMenuItem(): MenuItem | null {
	const sessionKey = activeSessionKey.value;
	if (!(sessionKey && gitRepos.value[sessionKey])) return null;
	return {
		id: "changes",
		label: translate("panes:changes"),
		description: stateText(sessionKey),
		icon: "branch",
		onSelect: () => openChanges(sessionKey),
	};
}

export function GitHeader() {
	const { t } = useTranslation("git");
	const sessionKey = activeSessionKey.value;
	const repo = sessionKey ? gitRepos.value[sessionKey] : null;
	const info = sessionKey ? gitPulls.value[sessionKey] : undefined;
	const checksState = info?.checks?.state ?? null;
	// The chat page mounts before the WebSocket opens, and RPCs fail until then.
	const online = connected.value;

	useEffect(() => {
		if (sessionKey && online) quietly(refreshStatus(sessionKey));
	}, [sessionKey, online]);

	// Another project, or another branch, has its own pull request.
	const mayHavePull = Boolean(repo?.branch && repo.remote);
	useEffect(() => {
		if (sessionKey && online && mayHavePull) quietly(refreshPull(sessionKey));
	}, [sessionKey, online, mayHavePull, repo?.root, repo?.branch]);

	useEffect(() => {
		const offGit = onEvent(WsEventName.Git, (payload) => {
			if (payload.sessionKey !== activeSessionKey.value) return;
			quietly(refreshStatus(payload.sessionKey));
			if (payload.kind === "push" || payload.kind === "pullRequest" || payload.kind === "rebase")
				quietly(refreshPull(payload.sessionKey));
		});
		const offChat = onEvent(WsEventName.Chat, (payload) => {
			if (
				payload.state === "final" &&
				payload.sessionKey === activeSessionKey.value &&
				gitRepos.value[payload.sessionKey]
			)
				quietly(refreshStatus(payload.sessionKey));
		});
		// Its project may be another one.
		const offSession = onEvent(WsEventName.Session, (payload) => {
			if (payload.kind === "patched" && payload.sessionKey === activeSessionKey.value)
				quietly(refreshStatus(activeSessionKey.value));
		});
		return () => {
			offGit();
			offChat();
			offSession();
		};
	}, []);

	useEffect(() => {
		if (!(sessionKey && checksState === "pending")) return;
		const timer = window.setInterval(() => {
			if (document.visibilityState === "visible") quietly(refreshPull(sessionKey));
		}, CHECKS_POLL_MS);
		return () => window.clearInterval(timer);
	}, [sessionKey, checksState]);

	if (!(sessionKey && repo)) return null;
	const pull = info?.pr ?? null;
	const label = stateText(sessionKey);

	return (
		<ChipButton
			icon="branch"
			label={t("openGit", { label })}
			title={label}
			onClick={() => openChanges(sessionKey)}
			marks={
				<>
					{repo.files.length > 0 ? <StatusDot tone="warn" label={t("uncommitted")} /> : null}
					{pull ? (
						<span className="chat-toolbar__pull">
							<Badge size="sm" tone={PULL_TONES[pull.state]}>
								#{pull.number}
							</Badge>
						</span>
					) : null}
					{checksState ? <Icon name={CHECK_ICONS[checksState]} size="sm" className={CHECK_TONES[checksState]} /> : null}
				</>
			}
		>
			<span className="chat-toolbar__branch block max-w-[22ch] truncate font-code">{repo.branch ?? t("detached")}</span>
		</ChipButton>
	);
}
