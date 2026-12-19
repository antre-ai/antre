// ── Command palette ──────────────────────────────────────────
//
// Cmd+K / Ctrl+K: pages, actions and session search in one list.

import type { VNode } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { sendRpc } from "../helpers";
import { useTranslation } from "../i18n";
import { currentPrefix, navigate, sessionPath } from "../router";
import { switchSession } from "../sessions";
import { buildCommands, type Command, closePalette, paletteOpen, startAgentPrompt } from "../stores/command-store";
import type { ComboboxOption } from "./ui/combobox-options";
import { Dialog } from "./ui/Dialog";
import { Kbd } from "./ui/Kbd";
import { OptionList } from "./ui/OptionList";

interface SessionHit {
	label?: string;
	sessionKey: string;
	snippet: string;
	messageIndex?: number;
}

interface PaletteOption extends ComboboxOption {
	run: () => void;
}

const COMMAND_GROUPS: ReadonlyArray<Command["group"]> = ["navigation", "settings", "actions"];
const SEARCH_DELAY_MS = 300;
const MAX_HITS = 5;

/** Open a search hit; in the chat view, scroll to and highlight the matching message. */
function openSessionHit(hit: SessionHit, query: string): void {
	if (currentPrefix === "/chats" && typeof hit.messageIndex === "number") {
		switchSession(hit.sessionKey, { query: query.trim(), messageIndex: hit.messageIndex });
	} else {
		navigate(sessionPath(hit.sessionKey));
	}
}

/** Sessions whose messages contain `query`, once the typing pauses. */
function useSessionHits(query: string): SessionHit[] {
	const [hits, setHits] = useState<SessionHit[]>([]);
	useEffect(() => {
		setHits([]);
		if (query.length < 2) return;
		let stale = false;
		const timer = setTimeout(() => {
			sendRpc<SessionHit[]>("sessions.search", { query, includeArchived: false })
				.then((res) => {
					if (!stale && res?.ok && Array.isArray(res.payload)) setHits(res.payload.slice(0, MAX_HITS));
				})
				.catch(() => undefined);
		}, SEARCH_DELAY_MS);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [query]);
	return hits;
}

function matches(command: Command, groupName: string, query: string): boolean {
	const needle = query.toLowerCase();
	const texts = [command.label, command.group, groupName, ...(command.keywords ?? [])];
	return texts.some((text) => text.toLowerCase().includes(needle));
}

function Palette(): VNode {
	const { t } = useTranslation("common");
	const [query, setQuery] = useState("");
	const commands = useMemo(buildCommands, []);
	const hits = useSessionHits(query);
	const prompt = query.trim();

	const options: PaletteOption[] = COMMAND_GROUPS.flatMap((id) => {
		const group = t(`palette.groups.${id}`);
		return commands
			.filter((command) => command.group === id && (!query || matches(command, group, query)))
			.map((command) => ({
				value: `command:${command.id}`,
				label: command.label,
				icon: command.icon,
				badges: command.shortcut ? <Kbd>{command.shortcut}</Kbd> : undefined,
				group,
				run: command.action,
			}));
	});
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
			value: `session:${hit.sessionKey}`,
			label: hit.label || hit.sessionKey,
			icon: "chat",
			meta: hit.snippet,
			group: t("palette.groups.sessions"),
			run: () => openSessionHit(hit, query),
		});
	}

	return (
		<Dialog bare open size="lg" title={t("header.commandPalette")} onClose={closePalette}>
			<OptionList
				className="max-md:max-h-[75dvh]"
				label={t("header.commandPalette")}
				searchLabel={t("actions.search")}
				options={options}
				onSearch={setQuery}
				onPick={(value) => {
					closePalette();
					options.find((option) => option.value === value)?.run();
				}}
			/>
		</Dialog>
	);
}

/** Mounted once, by `app.tsx`: closed, it forgets what was typed. */
export function CommandPalette(): VNode | null {
	return paletteOpen.value ? <Palette /> : null;
}
