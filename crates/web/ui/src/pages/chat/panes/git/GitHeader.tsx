// ── Session header chip: branch, pull request and checks ────

import { useEffect } from "preact/hooks";
import { onEvent } from "../../../../events";
import { useTranslation } from "../../../../i18n";
import { connected } from "../../../../signals";
import { activeSessionKey } from "../../../../stores/session-store";
import { WsEventName } from "../../../../types/ws-events";
import { openPane } from "../store";
import { gitPulls, gitRepos, refreshPull, refreshStatus, showGit } from "./api";
import { CheckIcon } from "./PullRequestPanel";

const CHANGES_PANE = "core/pane.changes";
/** Checks still running are polled this often while the page is visible. */
const CHECKS_POLL_MS = 60_000;

function quietly(promise: Promise<unknown>): void {
	promise.catch(() => undefined);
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
		if (!(sessionKey && online)) return;
		quietly(
			refreshStatus(sessionKey).then((loaded) => {
				if (loaded?.branch && loaded.remote) quietly(refreshPull(sessionKey));
			}),
		);
	}, [sessionKey, online]);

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
		return () => {
			offGit();
			offChat();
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
	const label = [
		repo.branch ?? t("detached"),
		pull ? `#${pull.number} ${t(`pr_${pull.state}`)}` : null,
		checksState ? t(`checks_${checksState}`) : null,
	]
		.filter(Boolean)
		.join(" · ");

	return (
		<button
			type="button"
			className="git-chip"
			aria-label={t("openGit", { label })}
			title={label}
			onClick={() => {
				showGit(sessionKey);
				openPane(CHANGES_PANE);
			}}
		>
			<span className="an-i an-i-branch an-i--sm" aria-hidden="true" />
			<span className="git-chip__branch truncate">{repo.branch ?? t("detached")}</span>
			{repo.files.length > 0 ? <span className="git-chip__dirty" title={t("uncommitted")} /> : null}
			{pull ? <span className={`git-pr__state git-pr__state--${pull.state}`}>#{pull.number}</span> : null}
			{checksState ? <CheckIcon state={checksState} /> : null}
		</button>
	);
}
