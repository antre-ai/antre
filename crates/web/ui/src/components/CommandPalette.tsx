// ── Command palette ──────────────────────────────────────────
//
// Cmd+K / Ctrl+K: pages, actions and sessions in one list.

import type { VNode } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { sendRpc } from "../helpers";
import { useTranslation } from "../i18n";
import { currentPrefix, navigate, sessionPath } from "../router";
import { switchSession } from "../sessions";
import { pendingDeleteKeys } from "../sessions/session-actions";
import { sessionDisplayName } from "../sessions/session-label";
import { sessionOption } from "../sessions/session-option";
import { buildCommands, type Command, closePalette, paletteOpen, startAgentPrompt } from "../stores/command-store";
import { compareSessionOrder, type Session, sessionStore } from "../stores/session-store";
import { textsMatch } from "../text-search";
import { PickerDialog } from "./PickerDialog";
import { isCronSession } from "./SessionViews";
import type { ComboboxOption } from "./ui/combobox-options";
import { Kbd } from "./ui/Kbd";
import { Spinner } from "./ui/Spinner";

interface MessageHit {
	label?: string;
	sessionKey: string;
	snippet: string;
	messageIndex?: number;
}

interface PaletteOption extends ComboboxOption {
	run: () => void;
}

const COMMAND_GROUPS: ReadonlyArray<Command["group"]> = ["navigation", "actions", "settings"];
const SEARCH_DELAY_MS = 300;
const MAX_HITS = 5;
const MAX_SESSIONS = 8;
const RECENT_SESSIONS = 5;

function openSession(key: string): void {
	if (currentPrefix === "/chats") switchSession(key);
	else navigate(sessionPath(key));
}

/** Open a search hit; in the chat view, scroll to and highlight the matching message. */
function openMessageHit(hit: MessageHit, query: string): void {
	if (currentPrefix === "/chats" && typeof hit.messageIndex === "number") {
		switchSession(hit.sessionKey, { query: query.trim(), messageIndex: hit.messageIndex });
	} else {
		navigate(sessionPath(hit.sessionKey));
	}
}

interface MessageSearch {
	hits: MessageHit[];
	searching: boolean;
}

/** Sessions whose messages contain `query`, once the typing pauses. */
function useMessageSearch(query: string): MessageSearch {
	const [search, setSearch] = useState<MessageSearch>({ hits: [], searching: false });
	useEffect(() => {
		const searching = query.length >= 2;
		setSearch({ hits: [], searching });
		if (!searching) return;
		let stale = false;
		const show = (hits: MessageHit[]): void => {
			if (!stale) setSearch({ hits, searching: false });
		};
		const timer = setTimeout(() => {
			sendRpc<MessageHit[]>("sessions.search", { query, includeArchived: false })
				.then((res) => show(res?.ok && Array.isArray(res.payload) ? res.payload.slice(0, MAX_HITS) : []))
				.catch(() => show([]));
		}, SEARCH_DELAY_MS);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [query]);
	return search;
}

function openableSessions(): Session[] {
	return sessionStore.sessions.value.filter(
		(session) => !(session.archived || isCronSession(session) || pendingDeleteKeys.value.has(session.key)),
	);
}

function recentSessions(): Session[] {
	return openableSessions()
		.sort((left, right) => (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0))
		.slice(0, RECENT_SESSIONS);
}

/** The server searches the messages only: the names are looked up here, at once. */
function sessionsNamed(query: string): Session[] {
	return openableSessions()
		.filter((session) => textsMatch(query, [sessionDisplayName(session)]))
		.sort(compareSessionOrder)
		.slice(0, MAX_SESSIONS);
}

function Palette(): VNode {
	const { t } = useTranslation("common");
	const [query, setQuery] = useState("");
	const commands = useMemo(buildCommands, []);
	const prompt = query.trim();
	const { hits, searching } = useMessageSearch(prompt);

	const named: PaletteOption[] = [];
	const others: PaletteOption[] = [];
	for (const id of COMMAND_GROUPS) {
		const group = t(`palette.groups.${id}`);
		const byName = (command: Command): boolean => textsMatch(prompt, [command.label]);
		const matching = commands.filter(
			(command) =>
				command.group === id && (byName(command) || textsMatch(prompt, [id, group, ...(command.keywords ?? [])])),
		);
		const inOrder = [...matching.filter(byName), ...matching.filter((command) => !byName(command))];
		(matching.some(byName) ? named : others).push(
			...inOrder.map((command) => ({
				value: `command:${command.id}`,
				label: command.label,
				icon: command.icon,
				badges: command.shortcut ? <Kbd>{command.shortcut}</Kbd> : undefined,
				group,
				run: command.action,
			})),
		);
	}

	// What has the words in its name comes before what is only related to them.
	const sessions = (prompt ? sessionsNamed(prompt) : recentSessions()).map((session) => ({
		...sessionOption(session),
		value: `session:${session.key}`,
		group: t(prompt ? "palette.groups.sessions" : "palette.groups.recent"),
		run: () => openSession(session.key),
	}));
	const options: PaletteOption[] = prompt ? [...named, ...sessions, ...others] : [...sessions, ...named, ...others];
	if (prompt) {
		options.push({
			value: "agent:ask",
			label: t("palette.askAgent"),
			icon: "spark",
			meta: prompt,
			group: t("palette.groups.agent"),
			run: () => startAgentPrompt(prompt),
		});
	}
	// Last: what arrives while one types must not move what Enter picks.
	for (const hit of hits) {
		options.push({
			value: `message:${hit.sessionKey}`,
			label: sessionDisplayName({ key: hit.sessionKey, label: hit.label }),
			icon: "chat",
			description: hit.snippet,
			group: t("palette.groups.messages"),
			run: () => openMessageHit(hit, query),
		});
	}

	return (
		<PickerDialog
			size="lg"
			title={t("header.commandPalette")}
			searchLabel={t("actions.search")}
			options={options}
			status={
				searching ? (
					<span className="inline-flex items-center gap-2">
						<Spinner />
						{t("palette.searching")}
					</span>
				) : undefined
			}
			onSearch={setQuery}
			onClose={closePalette}
			onPick={(value) => {
				closePalette();
				options.find((option) => option.value === value)?.run();
			}}
		/>
	);
}

/** Mounted once, by `app.tsx`: closed, it forgets what was typed. */
export function CommandPalette(): VNode | null {
	return paletteOpen.value ? <Palette /> : null;
}
