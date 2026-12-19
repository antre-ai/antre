// ── External coding agents ──────────────────────────────────
//
// Claude Code, Codex, Gemini CLI, opencode and any ACP agent the user adds.
// A session runs on one of them when `external_agent_kind` is set; user-added
// agents share the generic `acp` kind and are told apart by
// `external_agent_id`.

import { computed, signal } from "@preact/signals";
import { sendRpc } from "../helpers";
import { refusalReason } from "../rpc-error";
import type { ExternalAgentInfo, ExternalSessionSummary } from "../types";
import { type Session, sessionStore } from "./session-store";

export const externalAgents = signal<ExternalAgentInfo[]>([]);
export const externalAgentsLoaded = signal<boolean>(false);
/** Why the last `external_agents.list` failed: the agents shown are then older. */
export const externalAgentsError = signal<string | null>(null);

/** Stable identity of an agent: its kind, or `acp:<id>` for user-added ones. */
export function agentIdentity(kind: string, agentId?: string | null): string {
	return agentId ? `acp:${agentId}` : kind;
}

export function infoIdentity(agent: ExternalAgentInfo): string {
	return agentIdentity(agent.kind, agent.agentId);
}

export function sessionAgentIdentity(
	session: Pick<Session, "external_agent_kind" | "external_agent_id">,
): string | null {
	if (!session.external_agent_kind) return null;
	return agentIdentity(session.external_agent_kind, session.external_agent_id);
}

export function findAgent(identity: string | null): ExternalAgentInfo | null {
	if (!identity) return null;
	return externalAgents.value.find((agent) => infoIdentity(agent) === identity) || null;
}

/** Display name for a session's agent, even before the list has loaded. */
export function sessionAgentName(session: Pick<Session, "external_agent_kind" | "external_agent_id">): string | null {
	const identity = sessionAgentIdentity(session);
	if (!identity) return null;
	return findAgent(identity)?.name || session.external_agent_id || session.external_agent_kind;
}

export async function fetchExternalAgents(): Promise<ExternalAgentInfo[] | null> {
	try {
		const res = await sendRpc<ExternalAgentInfo[]>("external_agents.list", {});
		externalAgentsError.value = res?.ok ? null : refusalReason(res?.error);
		if (!res?.ok) return null;
		externalAgents.value = res.payload || [];
		externalAgentsLoaded.value = true;
		return externalAgents.value;
	} catch {
		return null;
	}
}

// ── Session list filter ─────────────────────────────────────

/** `all`, `antre` (no external agent) or an agent identity. */
export const ALL_AGENTS = "all";
export const ANTRE_ONLY = "antre";
const FILTER_STORAGE_KEY = "antre-session-agent-filter";

function readStoredFilter(): string {
	try {
		return localStorage.getItem(FILTER_STORAGE_KEY) || ALL_AGENTS;
	} catch {
		return ALL_AGENTS;
	}
}

export const sessionAgentFilter = signal<string>(readStoredFilter());

export function setSessionAgentFilter(value: string): void {
	sessionAgentFilter.value = value;
	try {
		localStorage.setItem(FILTER_STORAGE_KEY, value);
	} catch {
		// Private windows refuse storage; the filter then lasts for the page.
	}
}

export function matchesAgentFilter(session: Session, filter: string): boolean {
	if (filter === ALL_AGENTS) return true;
	const identity = sessionAgentIdentity(session);
	return filter === ANTRE_ONLY ? identity === null : identity === filter;
}

/** Agents that have at least one session, for the filter chips. */
export const agentsWithSessions = computed<{ identity: string; name: string }[]>(() => {
	const seen = new Map<string, string>();
	for (const session of sessionStore.sessions.value) {
		const identity = sessionAgentIdentity(session);
		if (identity && !seen.has(identity)) seen.set(identity, sessionAgentName(session) || identity);
	}
	return [...seen].map(([identity, name]) => ({ identity, name }));
});

// ── Starting and resuming agent sessions ────────────────────

export interface StartAgentSessionOptions {
	/** Resume this earlier agent session and import its history. */
	externalSessionId?: string;
	label?: string;
}

export interface StartedAgentSession {
	sessionKey: string;
	imported: number;
}

export function newSessionKey(): string {
	return `session:${crypto.randomUUID()}`;
}

/** Binds a fresh session to `agent`; the caller opens it. */
export async function startAgentSession(
	agent: ExternalAgentInfo,
	options: StartAgentSessionOptions = {},
): Promise<StartedAgentSession> {
	const sessionKey = newSessionKey();
	const res = await sendRpc<{ imported?: number }>("external_agents.bind", {
		sessionKey,
		kind: agent.kind,
		agentId: agent.agentId,
		externalSessionId: options.externalSessionId,
	});
	if (!res?.ok) throw new Error(refusalReason(res?.error));
	if (options.label) await sendRpc("sessions.patch", { key: sessionKey, label: options.label });
	return { sessionKey, imported: res.payload?.imported || 0 };
}

export async function listAgentSessions(agent: ExternalAgentInfo): Promise<ExternalSessionSummary[]> {
	const res = await sendRpc<{ sessions: ExternalSessionSummary[] }>("external_agents.sessions", {
		kind: agent.kind,
		agentId: agent.agentId,
	});
	if (!res?.ok) throw new Error(refusalReason(res?.error));
	return res.payload?.sessions || [];
}

export interface CustomAgentInput {
	id?: string;
	name: string;
	command: string;
	args: string[];
}

export async function saveCustomAgent(input: CustomAgentInput): Promise<void> {
	const res = await sendRpc("external_agents.custom.save", input);
	if (!res?.ok) throw new Error(refusalReason(res?.error));
	await fetchExternalAgents();
}

export async function removeCustomAgent(id: string): Promise<void> {
	const res = await sendRpc("external_agents.custom.remove", { id });
	if (!res?.ok) throw new Error(refusalReason(res?.error));
	await fetchExternalAgents();
}
