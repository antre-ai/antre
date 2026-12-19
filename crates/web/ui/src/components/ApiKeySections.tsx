// Each `/v1` request in agent mode runs in a session of its own, kept as an audit trail: they are
// listed apart from the conversations, one section per API key.

import type { VNode } from "preact";
import { useTranslation } from "../i18n";
import { apiKeySectionId } from "../sessions/organization";
import type { Session } from "../stores/session-store";
import { SessionSection } from "./SessionSections";

export interface ApiKeyGroup {
	id: number;
	name: string | null;
	sessions: Session[];
}

/** Group sessions by the API key that created them, in list order. */
export function groupByApiKey(sessions: Session[]): ApiKeyGroup[] {
	const groups = new Map<number, ApiKeyGroup>();
	for (const session of sessions) {
		if (session.apiKeyId === null) continue;
		let group = groups.get(session.apiKeyId);
		if (!group) {
			group = { id: session.apiKeyId, name: session.apiKeyName, sessions: [] };
			groups.set(session.apiKeyId, group);
		}
		group.sessions.push(session);
	}
	return [...groups.values()];
}

interface ApiKeySectionsProps {
	groups: ApiKeyGroup[];
	activeKey: string;
	renderTree: (session: Session, depth: number) => VNode;
}

export function ApiKeySections({ groups, activeKey, renderTree }: ApiKeySectionsProps): VNode {
	const { t } = useTranslation("sessions");
	return (
		<>
			{groups.map((group) => (
				<SessionSection
					key={group.id}
					id={apiKeySectionId(group.id)}
					title={group.name ? t("groups.apiKey", { name: group.name }) : t("groups.apiKeyFallback", { id: group.id })}
					count={group.sessions.length}
					collapsedByDefault
					forceOpen={group.sessions.some((session) => session.key === activeKey)}
				>
					{group.sessions.map((session) => renderTree(session, 0))}
				</SessionSection>
			))}
		</>
	);
}
