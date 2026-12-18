// ── Sessions by agent, project and date ─────────────────────

import { Fragment, type VNode } from "preact";
import * as gon from "../gon";
import { agentDisplayName } from "../helpers";
import { useTranslation } from "../i18n";
import { startNewSession } from "../sessions";
import { arrangeSessions, type BucketNode, type ProjectNode } from "../sessions/list-tree";
import { moveSessionToGroup, setPinned } from "../sessions/organization";
import { moveSessionToProject } from "../sessions/session-actions";
import { sessionAgentIdentity, sessionAgentName } from "../stores/external-agents-store";
import { projectStore } from "../stores/project-store";
import type { Session } from "../stores/session-store";
import type { MenuSpec } from "./ContextMenu";
import { SessionSection } from "./SessionSections";

const MAIN_AGENT = "agent:main";

function agentOf(session: Session): string {
	const external = sessionAgentIdentity(session);
	if (external) return `ext:${external}`;
	return `agent:${session.agent_id || "main"}`;
}

function agentOrder(a: string, b: string): number {
	if (a === MAIN_AGENT || b === MAIN_AGENT) return a === MAIN_AGENT ? -1 : b === MAIN_AGENT ? 1 : 0;
	const external = Number(a.startsWith("ext:")) - Number(b.startsWith("ext:"));
	return external || a.localeCompare(b);
}

function projectName(id: string): string {
	const project = projectStore.getById(id) as { label?: string; id: string } | null;
	return project?.label || id;
}

function agentName(id: string, sessions: Session[]): string {
	if (id.startsWith("ext:")) {
		const sample = sessions.find((session) => agentOf(session) === id);
		return (sample && sessionAgentName(sample)) || id.slice(4);
	}
	const agentId = id.slice("agent:".length);
	const named = agentDisplayName(agentId);
	if (named !== agentId || agentId !== "main") return named;
	const identity = gon.get("identity") as { name?: string } | null;
	return identity?.name || "antre";
}

/** Dropping a row outside pins and groups takes it out of them. */
function unplace(key: string, pinned: Set<string>): void {
	if (pinned.has(key)) void setPinned(key, false);
	void moveSessionToGroup(key, null);
}

interface SessionTreeProps {
	sessions: Session[];
	pinned: Set<string>;
	nowMs: number;
	renderTree: (session: Session, depth: number, inAgentSection?: boolean) => VNode;
}

export function SessionTree({ sessions, pinned, nowMs, renderTree }: SessionTreeProps): VNode {
	const { t } = useTranslation("sessions");
	const arrangement = arrangeSessions(sessions, {
		nowMs,
		agentOf,
		agentOrder,
		projectOrder: (a, b) => projectName(a).localeCompare(projectName(b)),
	});

	const buckets = (nodes: BucketNode<Session>[]): VNode[] =>
		nodes.map((node) => (
			<div key={node.bucket} className="session-date-group">
				<h4 className="session-date-heading">{t(`dates.${node.bucket}`)}</h4>
				{node.sessions.map((session) => renderTree(session, 0, arrangement.byAgent))}
			</div>
		));

	const projectMenu = (projectId: string): MenuSpec => ({
		label: projectName(projectId),
		items: [
			{
				id: "new-chat",
				label: t("tree.newChatHere"),
				icon: "icon-plus",
				onSelect: () => startNewSession(undefined, projectId),
			},
		],
	});

	const projects = (agentId: string, nodes: ProjectNode<Session>[]): VNode[] =>
		nodes.map((node) => {
			if (!arrangement.byProject) return <Fragment key={node.id || "none"}>{buckets(node.buckets)}</Fragment>;
			const id = `project:${agentId}:${node.id || "none"}`;
			return (
				<SessionSection
					key={id}
					id={id}
					title={node.id ? projectName(node.id) : t("tree.noProject")}
					count={node.count}
					level="project"
					menu={node.id ? () => projectMenu(node.id) : undefined}
					onDropSession={(key) => {
						unplace(key, pinned);
						void moveSessionToProject(key, node.id);
					}}
				>
					{buckets(node.buckets)}
				</SessionSection>
			);
		});

	return (
		<>
			{arrangement.agents.map((agent) => {
				if (!arrangement.byAgent) return <Fragment key={agent.id}>{projects(agent.id, agent.projects)}</Fragment>;
				const id = `agent:${agent.id}`;
				return (
					<SessionSection
						key={id}
						id={id}
						title={agentName(agent.id, sessions)}
						count={agent.count}
						onDropSession={(key) => unplace(key, pinned)}
					>
						{projects(agent.id, agent.projects)}
					</SessionSection>
				);
			})}
		</>
	);
}
