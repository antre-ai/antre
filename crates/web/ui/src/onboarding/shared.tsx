// ── Shared helpers for onboarding sub-modules ────────────────

import type { ComponentChildren, VNode } from "preact";
import { Button } from "../components/ui/Button";
import { Actions, PageHeader } from "../components/ui/Card";
import { Notice } from "../components/ui/Notice";
import { eventListeners } from "../events";
import { t } from "../i18n";
import { connectWs, subscribeEvents } from "../ws-connect";

// ── WebSocket bootstrap ─────────────────────────────────────

let wsStarted = false;
export function ensureWsConnected(): void {
	if (wsStarted) return;
	wsStarted = true;
	connectWs({
		backoff: { factor: 2, max: 10000 },
		onConnected: () => {
			subscribeEvents(["channel"]);
		},
		onFrame: (frame: { type: string; event?: string; payload?: Record<string, unknown> }) => {
			if (frame.type !== "event") return;
			const listeners = eventListeners[frame.event || ""] || [];
			listeners.forEach((h) => {
				h(frame.payload || {});
			});
		},
	});
}

// ── Shared components ───────────────────────────────────────

interface StepProps {
	title: string;
	description?: ComponentChildren;
	/** At the end of the title line. */
	headerActions?: ComponentChildren;
	children?: ComponentChildren;
}

/** One screen of the wizard: its title, what it is for, its content. Ends with `StepActions`. */
export function Step({ title, description, headerActions, children }: StepProps): VNode {
	return (
		<div className="flex flex-col gap-4">
			<PageHeader title={title} subtitle={description} actions={headerActions} />
			{children}
		</div>
	);
}

interface StepActionsProps {
	onBack?: (() => void) | null;
	onSkip?: (() => void) | null;
	/** What goes on with the setup. */
	children?: ComponentChildren;
}

export function StepActions({ onBack, onSkip, children }: StepActionsProps): VNode {
	return (
		<Actions>
			{onBack ? (
				<Button size="lg" onClick={onBack}>
					{t("common:actions.back")}
				</Button>
			) : null}
			{onSkip ? (
				<Button size="lg" variant="ghost" onClick={onSkip}>
					{t("common:actions.skip")}
				</Button>
			) : null}
			{children}
		</Actions>
	);
}

export function ErrorPanel({ message }: { message: string }): VNode {
	return (
		<Notice tone="error" className="whitespace-pre-line">
			{message}
		</Notice>
	);
}

// ── Utility helpers ─────────────────────────────────────────

export function preferredChatPath(): string {
	const key = localStorage.getItem("antre-session") || "main";
	return `/chats/${key.replace(/:/g, "/")}`;
}

export function detectBrowserTimezone(): string {
	try {
		const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return typeof timezone === "string" ? timezone.trim() : "";
	} catch {
		return "";
	}
}

export function bufferToBase64(buf: ArrayBuffer): string {
	const bytes = new Uint8Array(buf);
	let str = "";
	for (const b of bytes) str += String.fromCharCode(b);
	return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
