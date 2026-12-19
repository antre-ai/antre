// ── The session's agent, first part of the chat header breadcrumb ──

import type { VNode } from "preact";
import { useTranslation } from "../i18n";
import { Chip } from "./ui/Chip";
import { Avatar } from "./ui/List";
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
	/** No room for both names: the avatar stands for the agent. */
	narrow: boolean;
	onSelect: (agentId: string) => void;
}

export function SessionAgent({
	agentId,
	name,
	agents,
	defaultAgentId,
	canSwitch,
	switching,
	narrow,
	onSelect,
}: SessionAgentProps): VNode {
	const { t } = useTranslation("sessions");
	const emoji = agents.find((agent) => agent.id === agentId)?.emoji?.trim();
	const avatar = <Avatar size="sm">{emoji || [...name.trim()][0]?.toUpperCase() || "?"}</Avatar>;

	if (!canSwitch) {
		if (!narrow) return <Chip icon={avatar}>{name}</Chip>;
		return (
			<span className="inline-flex" title={name}>
				{avatar}
				<span className="sr-only">{name}</span>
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
		<MenuButton
			chip="default"
			icon={avatar}
			iconOnly={narrow}
			label={t("header.changeAgent", { agent: name })}
			getMenu={menu}
		>
			{switching ? t("header.switching") : name}
		</MenuButton>
	);
}
