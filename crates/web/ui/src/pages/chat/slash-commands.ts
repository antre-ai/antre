// ── Slash commands ───────────────────────────────────────────

import { chatAddMsg, updateCommandInputUI } from "../../chat-ui";
import { isTouch } from "../../components/ui/viewport";
import { COMPACT_TIMEOUT_MS, sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { isRecord } from "../../is-record";
import { fetchOrThrow, reasonOf, withReason } from "../../refusal";
import { clearActiveSession, clearSessionHistoryCache, fetchSessions, switchSession } from "../../sessions";
import * as S from "../../state";
import { modeText } from "../agents/built-in-text";
import { runAutocompactCommand } from "./autocompact";
import { addInsightsCard, addModesCard, addRollbackCard, type Insights, type RollbackTurn } from "./CommandCards";
import { addContextCard, type ContextData } from "./ContextCard";
import { type CommandPlace, commandPlace } from "./command-place";
import { runGoalCommand } from "./goal";
import { runLoopCommand } from "./loop";
import { askSideQuestion, SIDE_QUESTIONS_PANE } from "./panes/session/side-questions";
import { openPane } from "./panes/store";
import { runEffortCommand, runModelCommand, runUsageCommand } from "./slash-model";
import { removeNode } from "./transcript/actions";

// ── Types ────────────────────────────────────────────────────

/** Known slash command names — adding a name here requires a handler in `slashHandlers`. */
type SlashCommandName =
	| "autocompact"
	| "btw"
	| "clear"
	| "compact"
	| "context"
	| "cost"
	| "effort"
	| "fast"
	| "fork"
	| "goal"
	| "insights"
	| "loop"
	| "mode"
	| "model"
	| "new"
	| "output-style"
	| "reset"
	| "rollback"
	| "sh"
	| "usage";

export interface SlashCommand {
	name: SlashCommandName;
	description: string;
	/** Argument hint. Commands with one are inserted for editing instead of run on Enter. */
	args?: string;
}

/** Handler function for a slash command. */
type SlashHandler = (args: string) => void;

export interface ParsedSlash {
	name: string;
	args: string;
}

interface UnknownRecord {
	[key: string]: unknown;
}

interface ModePayload {
	id: string;
	name: string;
	/** The name in the configuration, which `/mode` accepts too. */
	configuredName: string;
	description: string;
	prompt: string;
}

interface ModesListPayload {
	modes: ModePayload[];
}

// ── Slash commands list ─────────────────────────────────────

export const slashCommands: SlashCommand[] = [
	{
		name: "autocompact",
		get description() {
			return t("chat:slash.desc.autocompact");
		},
		args: "[auto|<size>]",
	},
	{
		name: "btw",
		get description() {
			return t("chat:slash.desc.btw");
		},
		args: "<question>",
	},
	{
		name: "clear",
		get description() {
			return t("chat:slash.desc.clear");
		},
	},
	{
		name: "compact",
		get description() {
			return t("chat:slash.desc.compact");
		},
		args: "[model] [instructions]",
	},
	{
		name: "context",
		get description() {
			return t("chat:slash.desc.context");
		},
	},
	{
		name: "cost",
		get description() {
			return t("chat:slash.desc.cost");
		},
	},
	{
		name: "effort",
		get description() {
			return t("chat:slash.desc.effort");
		},
		args: "[off|minimal|low|medium|high|xhigh|max]",
	},
	{
		name: "fast",
		get description() {
			return t("chat:slash.desc.fast");
		},
		args: "[on|off|status]",
	},
	{
		name: "fork",
		get description() {
			return t("chat:slash.desc.fork");
		},
	},
	{
		name: "goal",
		get description() {
			return t("chat:slash.desc.goal");
		},
		args: '[--check "cmd"] <objective> [done when: …] [--turns N]',
	},
	{
		name: "insights",
		get description() {
			return t("chat:slash.desc.insights");
		},
		args: "[days]",
	},
	{
		name: "loop",
		get description() {
			return t("chat:slash.desc.loop");
		},
		args: "[interval] <prompt>",
	},
	{
		name: "mode",
		get description() {
			return t("chat:slash.desc.mode");
		},
		args: "[N|id|none]",
	},
	{
		name: "model",
		get description() {
			return t("chat:slash.desc.model");
		},
		args: "[name] [account]",
	},
	{
		name: "output-style",
		get description() {
			return t("chat:slash.desc.output_style");
		},
		args: "[N|id|none]",
	},
	{
		name: "new",
		get description() {
			return t("chat:slash.desc.new");
		},
	},
	{
		name: "reset",
		get description() {
			return t("chat:slash.desc.reset");
		},
	},
	{
		name: "rollback",
		get description() {
			return t("chat:slash.desc.rollback");
		},
		args: "[N]",
	},
	{
		name: "sh",
		get description() {
			return t("chat:slash.desc.sh");
		},
		args: "[on|off|command]",
	},
	{
		name: "usage",
		get description() {
			return t("chat:slash.desc.usage");
		},
	},
];

export function isBuiltinSlashCommand(name: string): boolean {
	return slashCommands.some((command) => command.name === name);
}

export function parseSlashCommand(text: string): ParsedSlash | null {
	if (!text || text.charAt(0) !== "/") return null;
	const body = text.substring(1).trim();
	if (!body) return null;
	const spaceIdx = body.indexOf(" ");
	if (spaceIdx === -1) return { name: body.toLowerCase(), args: "" };
	return {
		name: body.substring(0, spaceIdx).toLowerCase(),
		args: body.substring(spaceIdx + 1).trim(),
	};
}

function isShLocalToggle(args: string): boolean {
	if (!args) return true;
	const normalized = args.toLowerCase();
	return normalized === "on" || normalized === "off" || normalized === "exit";
}

export function shouldHandleSlashLocally(cmdName: string, args: string): boolean {
	if (cmdName === "sh") return isShLocalToggle(args);
	return slashCommands.some((c) => c.name === cmdName);
}

function commandModeText(): string {
	const where = S.sessionExecMode === "sandbox" ? "chat:slash.commandModeSandbox" : "chat:slash.commandModeHost";
	return isTouch() ? t(where) : `${t(where)} ${t("chat:slash.commandModeEsc")}`;
}

export function setCommandMode(enabled: boolean): void {
	S.setCommandModeEnabled(enabled);
	updateCommandInputUI();
}

function parseMode(value: unknown): ModePayload | null {
	if (!isRecord(value)) return null;
	const id = typeof value.id === "string" ? value.id : "";
	if (!id) return null;
	const configuredName = typeof value.name === "string" && value.name.trim() ? value.name : id;
	const description = typeof value.description === "string" ? value.description : "";
	return {
		id,
		configuredName,
		...modeText({ id, name: configuredName, description, builtIn: value.builtIn === true }),
		prompt: typeof value.prompt === "string" ? value.prompt : "",
	};
}

function parseModesListPayload(value: unknown): ModesListPayload {
	if (!(isRecord(value) && Array.isArray(value.modes))) return { modes: [] };
	return { modes: value.modes.map(parseMode).filter((mode): mode is ModePayload => mode !== null) };
}

function findMode(modes: ModePayload[], args: string): ModePayload | null {
	const normalized = args.trim().toLowerCase();
	const number = Number.parseInt(normalized, 10);
	if (Number.isInteger(number) && number > 0 && String(number) === normalized) {
		return modes[number - 1] || null;
	}
	return (
		modes.find((mode) => [mode.id, mode.name, mode.configuredName].some((name) => name.toLowerCase() === normalized)) ||
		null
	);
}

function setMode(place: CommandPlace, mode: ModePayload | null): void {
	sendRpc("modes.set_session", { session_key: place.key, mode_id: mode?.id ?? null }).then((res) => {
		if (!res.ok) {
			place.say("error", withReason(t(mode ? "chat:slash.setModeFailed" : "chat:slash.clearModeFailed"), res.error));
			return;
		}
		fetchSessions();
		const text = mode ? t("chat:slash.modeSet", { name: mode.name }) : t("chat:slash.modeCleared");
		if (place.isOpen()) chatAddMsg("system", text, true);
	});
}

function handleModeCommand(cmdArgs: string): void {
	const args = cmdArgs.trim();
	const place = commandPlace();
	const placeholder = chatAddMsg("busy", t("chat:slash.loadingModes"));
	sendRpc("modes.list", {}).then((listRes) => {
		removeNode(placeholder);
		if (!(args || place.isOpen())) return;
		if (!listRes.ok) {
			place.say("error", withReason(t("chat:slash.modesFailed"), listRes.error));
			return;
		}
		const modes = parseModesListPayload(listRes.payload).modes;
		if (!args) {
			if (modes.length > 0) addModesCard(modes, (mode) => setMode(commandPlace(), mode));
			else chatAddMsg("system", t("agents:page.noModes"));
			return;
		}
		const normalized = args.toLowerCase();
		if (["none", "off", "clear", "default", "reset"].includes(normalized)) {
			setMode(place, null);
			return;
		}
		const selected = findMode(modes, args);
		if (!selected) {
			place.say("error", t("chat:slash.unknownMode", { mode: args }));
			return;
		}
		setMode(place, selected);
	});
}

function handleRollbackCommand(cmdArgs: string): void {
	const arg = cmdArgs.trim();
	const place = commandPlace();
	if (!arg) {
		const placeholder = chatAddMsg("busy", t("chat:slash.loadingCheckpoints"));
		sendRpc<{ turns?: RollbackTurn[] }>("checkpoints.turns", { sessionKey: place.key, limit: 10 }).then((res) => {
			removeNode(placeholder);
			if (!place.isOpen()) return;
			if (!res.ok) {
				chatAddMsg("error", withReason(t("chat:slash.checkpointsFailed"), res.error));
				return;
			}
			const turns = res.payload?.turns ?? [];
			if (turns.length > 0) addRollbackCard(turns);
			else chatAddMsg("system", t("chat:slash.noCheckpoints"));
		});
		return;
	}
	const turn = Number(arg);
	if (!(Number.isInteger(turn) && turn > 0)) {
		chatAddMsg("error", t("chat:slash.rollbackUsage"));
		return;
	}
	const placeholder = chatAddMsg("busy", t("chat:slash.restoring", { turn }));
	sendRpc<{ restored?: number; errors?: string[] }>("checkpoints.restore", {
		sessionKey: place.key,
		turn,
	}).then((res) => {
		removeNode(placeholder);
		if (!res.ok) {
			place.say("error", withReason(t("chat:slash.rollbackFailed"), res.error));
			return;
		}
		const errors = res.payload?.errors || [];
		const restored = res.payload?.restored || 0;
		const suffix = errors.length ? ` ${t("chat:slash.errors", { count: errors.length, list: errors.join("; ") })}` : "";
		place.say(errors.length ? "error" : "system", `${t("chat:slash.restored", { count: restored, turn })}${suffix}`);
	});
}

type MultiTurnCommand = (sessionKey: string, command: string) => Promise<{ ok: boolean; text: string }>;

/** `/goal` and `/loop` answer with one line per fact. */
async function runMultiTurnCommand(run: MultiTurnCommand, args: string): Promise<void> {
	const place = commandPlace();
	const { ok, text } = await run(place.key, args.trim());
	place.say(ok ? "system" : "error", text || t("chat:slash.done"))?.classList.add("whitespace-pre-line!");
}

/** Shows what the server made of a conversation that it has compacted or cleared. */
function showAgain(place: CommandPlace): void {
	clearSessionHistoryCache(place.key);
	if (place.isOpen()) switchSession(place.key);
}

/** Adds the card of what the model gets. */
export function showContext(): void {
	const place = commandPlace();
	const placeholder = chatAddMsg("busy", t("chat:slash.loadingContext"));
	sendRpc("chat.context", { sessionKey: place.key }).then((res) => {
		removeNode(placeholder);
		if (!place.isOpen()) return;
		if (res.ok && res.payload) {
			try {
				addContextCard(res.payload as ContextData);
			} catch (fault) {
				console.error("could not draw the context", fault);
				chatAddMsg("error", t("chat:slash.contextFailed"));
			}
		} else chatAddMsg("error", withReason(t("chat:slash.contextFailed"), res.error));
	});
}

/**
 * Handler map — every `SlashCommandName` must have an entry here.
 * TypeScript will error at `satisfies` if a command is missing.
 */
const slashHandlers: Record<SlashCommandName, SlashHandler> = {
	clear: () => clearActiveSession(),

	cost: () => runUsageCommand(),

	effort: (args) => runEffortCommand(args),

	model: (args) => runModelCommand(args),

	usage: () => runUsageCommand(),

	compact: (args) => {
		const place = commandPlace();
		const placeholder = chatAddMsg("busy", t("chat:slash.compacting"));
		sendRpc("chat.compact", { sessionKey: place.key, args }, COMPACT_TIMEOUT_MS).then((res) => {
			removeNode(placeholder);
			if (res.ok) showAgain(place);
			else place.say("error", withReason(t("chat:slash.compactFailed"), res.error));
		});
	},

	autocompact: (args) => {
		const place = commandPlace();
		void runAutocompactCommand(place.key, args).then(({ ok, text }) => place.say(ok ? "system" : "error", text));
	},

	context: () => showContext(),

	mode: (args) => handleModeCommand(args),
	"output-style": (args) => handleModeCommand(args),

	new: () => switchSession(`session:${crypto.randomUUID()}`),

	reset: () => {
		const place = commandPlace();
		const placeholder = chatAddMsg("busy", t("chat:slash.resetting"));
		sendRpc("sessions.reset", { key: place.key }).then((res) => {
			removeNode(placeholder);
			if (res.ok) showAgain(place);
			else place.say("error", withReason(t("chat:slash.resetFailed"), res.error));
		});
	},

	sh: (args) => {
		const normalized = (args || "").toLowerCase();
		if (normalized === "off" || normalized === "exit") {
			setCommandMode(false);
			chatAddMsg("system", t("chat:slash.commandModeOff"));
			return;
		}
		setCommandMode(true);
		chatAddMsg("system", commandModeText());
	},

	insights: (args) => {
		const days = Number(args.trim()) || 30;
		const place = commandPlace();
		const placeholder = chatAddMsg("busy", t("chat:slash.loadingInsights", { count: days }));
		fetchOrThrow(`/api/metrics/insights?days=${days}`)
			.then((response) => response.json())
			.finally(() => removeNode(placeholder))
			.then((data: Insights) => {
				if (place.isOpen()) addInsightsCard(data);
			})
			.catch((cause: unknown) => {
				if (place.isOpen()) chatAddMsg("error", t("chat:slash.insightsFailed", { error: reasonOf(cause) }));
			});
	},

	btw: (args) => {
		if (!args.trim()) {
			chatAddMsg("error", t("chat:slash.btwUsage"));
			return;
		}
		openPane(SIDE_QUESTIONS_PANE);
		void askSideQuestion(args.trim());
	},

	fast: (args) => {
		const arg = args.trim().toLowerCase();
		const place = commandPlace();
		const placeholder = chatAddMsg("busy", t("chat:slash.fastMode"));
		sendRpc("chat.send_sync", { sessionKey: place.key, text: `/fast ${arg}`.trim() }).then((res) => {
			removeNode(placeholder);
			if (res.ok && res.payload) {
				const text = typeof res.payload === "string" ? res.payload : (res.payload as UnknownRecord).text;
				place.say("system", String(text || t("chat:slash.done")));
			} else place.say("error", withReason(t("chat:slash.fastFailed"), res.error));
		});
	},

	fork: (args) => {
		const place = commandPlace();
		const placeholder = chatAddMsg("busy", t("chat:slash.forking"));
		sendRpc("sessions.fork", { key: place.key, label: args.trim() || undefined }).then((res) => {
			removeNode(placeholder);
			if (res.ok && res.payload) {
				const payload = res.payload as UnknownRecord;
				const key = String(payload.key || payload.sessionKey || "");
				fetchSessions();
				if (key && place.isOpen()) switchSession(key);
				else place.say("system", t("chat:slash.forked"));
			} else place.say("error", withReason(t("chat:slash.forkFailed"), res.error));
		});
	},

	rollback: (args) => handleRollbackCommand(args),

	goal: (args) => {
		void runMultiTurnCommand(runGoalCommand, args);
	},

	loop: (args) => {
		void runMultiTurnCommand(runLoopCommand, args);
	},
};

export function handleSlashCommand(cmdName: string, cmdArgs: string): void {
	const handler = slashHandlers[cmdName as SlashCommandName];
	if (handler) handler(cmdArgs);
}
