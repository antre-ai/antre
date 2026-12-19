// ── Command palette store ────────────────────────────────────
//
// Signal-driven state for the command palette. Its settings are those of the
// settings menu, so that both find the same pages under the same names.

import { signal } from "@preact/signals";
import type { IconName } from "../components/ui/Icon";
import { t } from "../i18n";
import { modUi, runCommandWithEffects } from "../mods/store";
import { shortcutsHelpOpen, shortcutText } from "../pages/chat/shortcut-keys";
import { getVisibleSections, sectionLabel, sectionTexts } from "../pages/settings-sections";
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

export function buildCommands(): Command[] {
	const cmds: Command[] = [
		{
			id: "nav-chats",
			label: t("common:palette.sessions"),
			group: "navigation",
			icon: "chat",
			keywords: ["sessions", "chats", "conversation"],
			action: nav(routes.chats),
		},
	];

	// ── Settings sections ────────────────────────────────────
	for (const section of getVisibleSections()) {
		if (section.group !== undefined) continue;
		cmds.push({
			id: `set-${section.id}`,
			label: sectionLabel(section),
			group: "settings",
			icon: section.icon,
			keywords: sectionTexts(section),
			action: () => navigate(settingsPath(section.id)),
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
