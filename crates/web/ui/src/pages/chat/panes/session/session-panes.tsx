// ── Sessions in the side dock ───────────────────────────────
//
// Another session opens as a dock tab beside the conversation: the chat page
// itself in embedded mode (`?embed=1`), with its own connection, so it
// streams, approves and replies independently. Opening one widens the dock
// to half the space, which makes the two sessions a split view.

import { effect } from "@preact/signals";
import { findPane, registerPane } from "../../../../contrib/panes";
import { sessionPath } from "../../../../router";
import { closePane, dockState, dockWidth, openPane, setDockWidth } from "../store";

const PANE_PREFIX = "core/pane.session.";

/** Pane id for a session key; keys hold `:` and other characters ids refuse. */
export function sessionPaneId(sessionKey: string): string {
	const slug = sessionKey
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return `${PANE_PREFIX}${slug || "session"}`;
}

export function embeddedSessionUrl(sessionKey: string): string {
	return `${sessionPath(sessionKey)}?embed=1`;
}

interface SessionFrameProps {
	sessionKey: string;
	title: string;
}

function SessionFrame({ sessionKey, title }: SessionFrameProps) {
	return <iframe className="session-pane-frame" src={embeddedSessionUrl(sessionKey)} title={title} />;
}

const registered = new Map<string, () => void>();

/** Show `sessionKey` in the side dock, beside the session on screen. */
export function openSessionInPane(sessionKey: string, title: string): void {
	const id = sessionPaneId(sessionKey);
	if (!findPane(id)) {
		const dispose = registerPane({
			id,
			title: () => title,
			icon: "an-i-chat",
			menuIcon: "icon-chat",
			order: 100,
			render: () => <SessionFrame sessionKey={sessionKey} title={title} />,
		});
		registered.set(id, dispose);
	}
	openPane(id);
	const main = document.querySelector<HTMLElement>("#pageContent");
	const half = Math.round((main?.clientWidth ?? window.innerWidth) / 2);
	if (dockWidth.value < half) setDockWidth(half);
}

export function closeSessionPane(sessionKey: string): void {
	closePane(sessionPaneId(sessionKey));
}

/** Drops session panes once their tab is closed; returns the disposer. */
export function trackSessionPanes(): () => void {
	return effect(() => {
		const open = new Set(dockState.value.open);
		for (const [id, dispose] of registered) {
			if (open.has(id)) continue;
			dispose();
			registered.delete(id);
		}
	});
}
