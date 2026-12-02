// ── Custom slash commands ───────────────────────────────────
//
// Markdown prompt files from the project's `.antre/commands` and
// `.claude/commands`, Antre's `commands/` and `~/.claude/commands`, listed by
// `commands.list` and expanded server-side by `commands.expand`.

import { sendRpc } from "../../helpers";
import { t } from "../../i18n";

export type CustomCommandSource = "project" | "antre" | "claude" | "plugin";

export interface CustomCommandInfo {
	name: string;
	description: string;
	argumentHint?: string;
	model?: string;
	allowedTools?: string[];
	source: CustomCommandSource;
}

export interface ExpandedCommand {
	prompt: string;
	model?: string | null;
	allowedTools: string[];
}

let commands: CustomCommandInfo[] = [];
let loadedFor: string | null = null;
let pending: Promise<void> | null = null;

function isCommandInfo(value: unknown): value is CustomCommandInfo {
	if (!(value && typeof value === "object")) return false;
	const record = value as Record<string, unknown>;
	return typeof record.name === "string" && typeof record.description === "string";
}

/** The commands last listed for the session. */
export function customCommands(): readonly CustomCommandInfo[] {
	return commands;
}

export function findCustomCommand(name: string): CustomCommandInfo | undefined {
	return commands.find((command) => command.name === name);
}

/** List the session's commands again; concurrent calls share one request. */
export function refreshCustomCommands(sessionKey: string): Promise<void> {
	if (pending && loadedFor === sessionKey) return pending;
	loadedFor = sessionKey;
	pending = sendRpc<{ commands?: unknown[] }>("commands.list", { sessionKey })
		.then((res) => {
			if (loadedFor !== sessionKey) return;
			commands = res?.ok ? (res.payload?.commands || []).filter(isCommandInfo) : [];
		})
		.finally(() => {
			pending = null;
		});
	return pending;
}

/** The prompt for `/name arguments`; throws with the server's message on error. */
export async function expandCustomCommand(sessionKey: string, name: string, args: string): Promise<ExpandedCommand> {
	const res = await sendRpc<{ prompt?: unknown; model?: unknown; allowedTools?: unknown }>("commands.expand", {
		sessionKey,
		name,
		arguments: args,
	});
	if (!(res?.ok && typeof res.payload?.prompt === "string")) {
		throw new Error(res?.error?.message || t("chat:slash.customFailed", { name }));
	}
	const tools = Array.isArray(res.payload.allowedTools) ? res.payload.allowedTools : [];
	return {
		prompt: res.payload.prompt,
		model: typeof res.payload.model === "string" ? res.payload.model : null,
		allowedTools: tools.filter((tool): tool is string => typeof tool === "string"),
	};
}
