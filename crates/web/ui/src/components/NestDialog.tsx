// ── "Nest under…": picks the parent of a session ────────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { t } from "../i18n";
import { nestingSessionKey, setSessionParent } from "../sessions/session-actions";
import { sessionOption } from "../sessions/session-option";
import { type Session, sessionStore } from "../stores/session-store";
import { textsMatch } from "../text-search";
import { PickerDialog } from "./PickerDialog";

/** `key` and every session below it in the tree: none of them can become its parent. */
function subtreeKeys(key: string, all: Session[]): Set<string> {
	const keys = new Set([key]);
	let grew = true;
	while (grew) {
		grew = false;
		for (const session of all) {
			if (session.parentSessionKey && keys.has(session.parentSessionKey) && !keys.has(session.key)) {
				keys.add(session.key);
				grew = true;
			}
		}
	}
	return keys;
}

function possibleParents(session: Session): Session[] {
	const all = sessionStore.sessions.value;
	const excluded = subtreeKeys(session.key, all);
	return all
		.filter((other) => !(excluded.has(other.key) || other.key.startsWith("cron:")))
		.filter((other) => !other.archived || other.key === session.parentSessionKey)
		.sort((left, right) => right.updatedAt - left.updatedAt);
}

function OpenNestDialog({ session }: { session: Session }): VNode {
	const [query, setQuery] = useState("");
	const close = (): void => {
		nestingSessionKey.value = null;
	};
	const options = possibleParents(session).map(sessionOption);
	return (
		<PickerDialog
			title={t("sessions:menu.nestUnderTitle")}
			searchLabel={t("sessions:menu.findSession")}
			options={options.filter(({ label, description }) => textsMatch(query, [label, description]))}
			value={session.parentSessionKey}
			status={options.length === 0 ? t("sessions:menu.nestNoCandidates") : undefined}
			onSearch={setQuery}
			onClose={close}
			onPick={(parent) => {
				close();
				if (parent !== session.parentSessionKey) void setSessionParent(session.key, parent);
			}}
		/>
	);
}

/** Mounted once, by `app.tsx`; the menu of a session opens it. */
export function NestDialog(): VNode | null {
	const session = sessionStore.sessions.value.find((other) => other.key === nestingSessionKey.value);
	return session ? <OpenNestDialog session={session} /> : null;
}
