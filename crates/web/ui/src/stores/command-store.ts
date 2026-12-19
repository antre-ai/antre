// ── Command palette store ────────────────────────────────────
//
// Signal-driven state for the command palette. Commands are built
// dynamically from gon-injected routes so they stay in sync with
// what the server exposes.

import { signal } from "@preact/signals";
import type { IconName } from "../components/ui/Icon";
import * as gon from "../gon";
import { t } from "../i18n";
import { modUi, runCommandWithEffects } from "../mods/store";
import { shortcutsHelpOpen, shortcutText } from "../pages/chat/shortcut-keys";
import { navigate } from "../router";
import { routes, settingsPath } from "../routes";
import { setThemeMode } from "../theme";
import { signOut } from "./auth-ui-store";

// ── Types ────────────────────────────────────────────────────

export interface Command {
	id: string;
	label: string;
	group: "navigation" | "settings" | "actions";
	icon?: IconName;
	shortcut?: string;
	keywords?: string[];
	action: () => void;
}

// ── Signals ──────────────────────────────────────────────────

export const paletteOpen = signal(false);

let agentPromptHandler: ((prompt: string) => void) | null = null;

export function togglePalette(): void {
	paletteOpen.value = !paletteOpen.value;
}

export function closePalette(): void {
	paletteOpen.value = false;
}

export function setAgentPromptHandler(handler: (prompt: string) => void): void {
	agentPromptHandler = handler;
}

export function startAgentPrompt(prompt: string): void {
	agentPromptHandler?.(prompt);
}

// ── Command registry ─────────────────────────────────────────

function nav(path: string | undefined): () => void {
	return () => {
		if (path) navigate(path);
	};
}

function settingsNav(id: string): () => void {
	return () => navigate(settingsPath(id));
}

export function buildCommands(): Command[] {
	const cmds: Command[] = [];

	// ── Navigation ───────────────────────────────────────────
	cmds.push(
		{
			id: "nav-chats",
			label: t("common:palette.chats"),
			group: "navigation",
			icon: "chat",
			keywords: ["sessions", "conversation"],
			action: nav(routes.chats),
		},
		{
			id: "nav-providers",
			label: t("settings:nav.items.providers"),
			group: "navigation",
			icon: "spark",
			keywords: ["llm", "llms", "model", "models", "api", "providers", "modèles", "fournisseurs"],
			action: nav(routes.providers),
		},
		{
			id: "nav-projects",
			label: t("settings:nav.items.projects"),
			group: "navigation",
			icon: "folder",
			keywords: ["workspace"],
			action: settingsNav("projects"),
		},
		{
			id: "nav-skills",
			label: t("settings:nav.items.skills"),
			group: "navigation",
			icon: "book",
			keywords: ["ability", "tool"],
			action: settingsNav("skills"),
		},
		{
			id: "nav-crons",
			label: t("settings:nav.items.crons"),
			group: "navigation",
			icon: "clock",
			keywords: ["schedule", "job", "timer"],
			action: nav(routes.crons),
		},
		{
			id: "nav-logs",
			label: t("settings:nav.items.logs"),
			group: "navigation",
			icon: "scroll",
			keywords: ["log", "output"],
			action: nav(routes.logs),
		},
		{
			id: "nav-metrics",
			label: t("settings:nav.items.monitoring"),
			group: "navigation",
			icon: "activity",
			keywords: ["monitoring", "dashboard", "stats"],
			action: settingsNav("monitoring"),
		},
	);

	// ── Settings sections ────────────────────────────────────
	cmds.push(
		{
			id: "set-profile",
			label: t("settings:nav.items.profile"),
			group: "settings",
			icon: "user",
			keywords: ["identity", "name", "avatar"],
			action: settingsNav("profile"),
		},
		{
			id: "set-agents",
			label: t("settings:nav.items.agents"),
			group: "settings",
			icon: "users",
			keywords: ["agent", "preset"],
			action: settingsNav("agents"),
		},
		{
			id: "set-nodes",
			label: t("settings:nav.items.nodes"),
			group: "settings",
			icon: "cpu",
			keywords: ["node", "cluster"],
			action: settingsNav("nodes"),
		},
		{
			id: "set-environment",
			label: t("settings:nav.items.environment"),
			group: "settings",
			icon: "sliders",
			keywords: ["env", "variable"],
			action: settingsNav("environment"),
		},
		{
			id: "set-memory",
			label: t("settings:nav.items.memory"),
			group: "settings",
			icon: "brain",
			keywords: ["knowledge", "context"],
			action: settingsNav("memory"),
		},
		{
			id: "set-notifications",
			label: t("settings:nav.items.notifications"),
			group: "settings",
			icon: "bell",
			keywords: ["alert", "notify"],
			action: settingsNav("notifications"),
		},
		{
			id: "set-webhooks",
			label: t("settings:nav.items.webhooks"),
			group: "settings",
			icon: "webhook",
			keywords: ["webhook", "hook", "callback"],
			action: settingsNav("webhooks"),
		},
		{
			id: "set-heartbeat",
			label: t("settings:nav.items.heartbeat"),
			group: "settings",
			icon: "heart",
			keywords: ["pulse", "health"],
			action: settingsNav("heartbeat"),
		},
		{
			id: "set-security",
			label: t("settings:nav.items.security"),
			group: "settings",
			icon: "key",
			keywords: ["password", "passkey", "auth", "security"],
			action: settingsNav("security"),
		},
		{
			id: "set-vault",
			label: t("settings:nav.items.vault"),
			group: "settings",
			icon: "lock",
			keywords: ["vault", "encrypt", "secret"],
			action: settingsNav("vault"),
		},
		{
			id: "set-ssh",
			label: "SSH",
			group: "settings",
			icon: "server",
			keywords: ["key", "remote"],
			action: settingsNav("ssh"),
		},
		{
			id: "set-remote",
			label: t("onboarding:remote.title"),
			group: "settings",
			icon: "globe",
			keywords: ["tailscale", "tunnel"],
			action: settingsNav("remote-access"),
		},
		{
			id: "set-sandboxes",
			label: t("settings:nav.items.sandboxes"),
			group: "settings",
			icon: "box",
			keywords: ["container", "docker"],
			action: settingsNav("sandboxes"),
		},
		{
			id: "set-channels",
			label: t("settings:nav.items.channels"),
			group: "settings",
			icon: "send",
			keywords: ["telegram", "whatsapp", "slack", "discord"],
			action: settingsNav("channels"),
		},
		{
			id: "set-hooks",
			label: t("settings:nav.items.hooks"),
			group: "settings",
			icon: "hook",
			keywords: ["hook", "automation"],
			action: settingsNav("hooks"),
		},
		{
			id: "set-mcp",
			label: t("agents:page.mcpServers"),
			group: "settings",
			icon: "plug",
			keywords: ["mcp", "server", "protocol"],
			action: settingsNav("mcp"),
		},
		{
			id: "set-tools",
			label: t("settings:nav.items.tools"),
			group: "settings",
			icon: "wrench",
			keywords: ["tool", "function"],
			action: settingsNav("tools"),
		},
		{
			id: "set-voice",
			label: t("settings:nav.items.voice"),
			group: "settings",
			icon: "mic",
			keywords: ["speech", "audio", "transcribe"],
			action: settingsNav("voice"),
		},
		{
			id: "set-config",
			label: t("settings:nav.items.config"),
			group: "settings",
			icon: "settings",
			keywords: ["toml", "config", "file"],
			action: settingsNav("config"),
		},
	);

	// Conditional settings
	if (gon.get("terminal_enabled")) {
		cmds.push({
			id: "set-terminal",
			label: t("settings:nav.items.terminal"),
			group: "settings",
			icon: "terminal",
			keywords: ["shell", "bash", "console"],
			action: settingsNav("terminal"),
		});
	}
	if (gon.get("graphql_enabled")) {
		cmds.push({
			id: "set-graphql",
			label: t("settings:nav.items.graphql"),
			group: "settings",
			icon: "graph",
			keywords: ["query", "playground"],
			action: settingsNav("graphql"),
		});
	}
	if (gon.get("connectors_enabled")) {
		cmds.push({
			id: "set-connectors",
			label: t("settings:nav.items.connectors"),
			group: "settings",
			icon: "link",
			keywords: ["connector", "caldav", "calendar", "dataset", "sync"],
			action: settingsNav("connectors"),
		});
	}

	// ── Actions ──────────────────────────────────────────────
	cmds.push(
		{
			id: "act-new-session",
			label: t("sessions:list.newSession"),
			group: "actions",
			icon: "plus",
			shortcut: shortcutText("new-chat"),
			keywords: ["create", "start", "new"],
			action: () => {
				const btn = document.getElementById("newSessionBtn");
				if (btn) btn.click();
			},
		},
		{
			id: "act-toggle-sessions",
			label: t("chat:shortcuts.toggleSidebar"),
			group: "actions",
			icon: "sidebar",
			shortcut: shortcutText("sidebar"),
			keywords: ["sidebar", "sessions", "hide", "show"],
			action: () => {
				void import("../pages/chat/shortcuts").then((mod) => mod.toggleSidebar());
			},
		},
		{
			id: "act-copy-last-reply",
			label: t("chat:shortcuts.copyLast"),
			group: "actions",
			icon: "copy",
			shortcut: shortcutText("copy"),
			keywords: ["copy", "answer", "reply", "last"],
			action: () => {
				void import("../pages/chat/shortcuts").then((mod) => mod.copyLastReply());
			},
		},
		{
			id: "act-shortcuts",
			label: t("chat:shortcuts.title"),
			group: "actions",
			icon: "info",
			shortcut: shortcutText("help"),
			keywords: ["keyboard", "shortcuts", "keys", "help"],
			action: () => {
				shortcutsHelpOpen.value = true;
			},
		},
		{
			id: "act-theme",
			label: t("common:palette.toggleTheme"),
			group: "actions",
			icon: "sun",
			keywords: ["dark", "light", "theme", "mode"],
			action: () => {
				const current = document.documentElement.getAttribute("data-theme");
				setThemeMode(current === "dark" ? "light" : "dark");
			},
		},
		{
			id: "act-logout",
			label: t("common:header.signOut"),
			group: "actions",
			icon: "logout",
			keywords: ["logout", "signout", "disconnect"],
			action: signOut,
		},
	);

	// ── Mod commands ─────────────────────────────────────────
	for (const mod of modUi.value) {
		for (const command of mod.commands) {
			cmds.push({
				id: `mod:${mod.id}/${command.id}`,
				// Attributed so a mod cannot pass its command off as the app's.
				label: `${command.title} (${mod.name})`,
				group: "actions",
				icon: "puzzle",
				keywords: [...command.keywords, mod.id, "mod"],
				action: () => void runCommandWithEffects(mod.id, command.id),
			});
		}
	}

	return cmds;
}
