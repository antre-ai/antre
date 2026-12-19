// ── A session in a list to pick from ────────────────────────

import type { ComboboxOption } from "../components/ui/combobox-options";
import { agentDisplayName } from "../helpers";
import { projectStore } from "../stores/project-store";
import { type Session, sessionStore } from "../stores/session-store";
import { sessionDisplayName } from "./session-label";
import { formatSessionTimestamp } from "./session-time";

/** Sessions often share a name: the agent, the project and the time say which one it is. */
export function sessionOption(session: Session): ComboboxOption {
	const severalAgents = sessionStore.sessions.value.some((other) => other.agent_id !== session.agent_id);
	const place = [
		severalAgents ? agentDisplayName(session.agent_id || "main") : null,
		projectStore.getById(session.projectId)?.label,
	];
	return {
		value: session.key,
		label: sessionDisplayName(session),
		icon: "chat",
		description: place.filter(Boolean).join(" \u00b7 ") || undefined,
		meta: formatSessionTimestamp(session.updatedAt),
	};
}
