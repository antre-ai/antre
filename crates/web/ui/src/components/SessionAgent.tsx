// ── The session's agent, first part of the chat header breadcrumb ──

import type { VNode } from "preact";
import { useTranslation } from "../i18n";
import { MenuButton, type MenuSpec } from "./ui/Menu";

export interface AgentOption {
	id: string;
	name: string;
	emoji?: string;
	is_default?: boolean;
	[key: string]: unknown;
}

interface SessionAgentProps {
	agentId: string;
	/** Display name of the session's agent. */
	name: string;
	agents: AgentOption[];
	defaultAgentId: string;
	/** False when there is no other agent to pick, or the session keeps its own. */
	canSwitch: boolean;
	switching: boolean;
	onSelect: (agentId: string) => void;
}

export function SessionAgent({
	agentId,
	name,
	agents,
	defaultAgentId,
	canSwitch,
	switching,
	onSelect,
}: SessionAgentProps): VNode {
	const { t } = useTranslation("sessions");
	const emoji = agents.find((agent) => agent.id === agentId)?.emoji?.trim();
	const initial = [...name.trim()][0]?.toUpperCase() || "?";

	// Phones have no room for both names: the avatar stands for the agent there.
	const content = (
		<>
			<span
				className={`shrink-0 w-[18px] h-[18px] inline-flex items-center justify-center rounded-corner-xs leading-none ${
					emoji ? "text-sm" : "bg-lake text-on-lake text-[11px] font-semibold"
				}`}
				aria-hidden="true"
			>
				{emoji || initial}
			</span>
			<span className="max-sm:sr-only max-w-40 truncate">{switching ? t("header.switching") : name}</span>
		</>
	);

	if (!canSwitch) {
		return (
			<span className="session-agent" title={name}>
				{content}
			</span>
		);
	}

	const menu = (): MenuSpec => ({
		label: t("header.sessionAgent"),
		items: agents.map((agent) => ({
			id: agent.id,
			label: `${agent.emoji ? `${agent.emoji} ` : ""}${agent.name}${
				agent.id === defaultAgentId ? t("header.defaultAgentSuffix") : ""
			}`,
			checked: agent.id === agentId,
			disabled: switching,
			onSelect: () => onSelect(agent.id),
		})),
	});
	return (
		<MenuButton bare className="session-agent" label={t("header.changeAgent", { agent: name })} getMenu={menu}>
			{content}
		</MenuButton>
	);
}
