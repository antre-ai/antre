// What an empty session shows in place of its messages.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button, ButtonLink } from "../components/ui/Button";
import { ChipButton } from "../components/ui/Chip";
import { Icon, type IconName } from "../components/ui/Icon";
import { EmptyState } from "../components/ui/States";
import * as gon from "../gon";
import { parseAgentsListPayload, sendRpc } from "../helpers";
import { useTranslation } from "../i18n";
import { navigate } from "../router";
import { routes, settingsPath } from "../routes";
import { sessionStore } from "../stores/session-store";

const FEATURES: Array<{ icon: IconName; labelKey: string }> = [
	{ icon: "chat", labelKey: "welcome.features.models" },
	{ icon: "terminal", labelKey: "welcome.features.sandbox" },
	{ icon: "globe", labelKey: "welcome.features.web" },
	{ icon: "brain", labelKey: "welcome.features.memory" },
	{ icon: "puzzle", labelKey: "welcome.features.extend" },
];

interface WelcomeAgent {
	id: string;
	name: string;
	emoji: string;
}

interface WelcomeAgents {
	defaultId: string;
	agents: WelcomeAgent[];
}

async function listAgents(): Promise<WelcomeAgents | null> {
	const res = await sendRpc<Parameters<typeof parseAgentsListPayload>[0]>("agents.list", {});
	if (!(res?.ok && res.payload)) return null;
	const { agents, defaultId } = parseAgentsListPayload(res.payload);
	return {
		defaultId,
		agents: agents.flatMap(({ id, name, emoji }) => (id ? [{ id, name: name || id, emoji: emoji || "" }] : [])),
	};
}

export function WelcomeCard({ sessionKey }: { sessionKey: string }): VNode {
	const { t } = useTranslation("chat");
	const [list, setList] = useState<WelcomeAgents | null>(null);
	const session = sessionStore.getByKey(sessionKey);
	session?.dataVersion.value;
	useEffect(() => {
		void listAgents().then(setList);
	}, []);

	const identity = gon.get("identity");
	const activeId = session?.agent_id || list?.defaultId;
	const active = list?.agents.find((agent) => agent.id === activeId);
	const emoji = active ? active.emoji : identity?.emoji;
	// The name is emphasised: the sentence is split around it.
	const [before, after = ""] = t("welcome.intro", { name: "\u0001" }).split("\u0001");

	async function pick(agentId: string): Promise<void> {
		// `sessions.ts`, which this action needs, loads this card.
		const { setSessionAgent } = await import("./session-actions");
		void setSessionAgent(sessionKey, agentId);
	}

	return (
		<div className="flex flex-col items-center gap-6 px-6 py-10 max-w-md text-center">
			<div className="flex flex-col items-center gap-1">
				{emoji ? (
					<div className="mb-3 text-4xl" aria-hidden="true">
						{emoji}
					</div>
				) : null}
				<h2 className="font-display text-title text-ink-strong">
					{identity?.user_name ? t("welcome.greeting", { name: identity.user_name }) : t("welcome.greetingNoName")}
				</h2>
				<p className="text-body text-ink-muted">
					{before}
					<span className="font-medium text-ink">{active?.name || identity?.name || "Antre"}</span>
					{after}
				</p>
			</div>
			{list ? (
				<fieldset
					data-welcome-agents
					className="flex flex-wrap items-center justify-center gap-2 w-full"
					aria-label={t("sessions:header.sessionAgent")}
				>
					{list.agents.map((agent) => (
						<ChipButton key={agent.id} pressed={agent.id === activeId} onClick={() => void pick(agent.id)}>
							{agent.emoji ? `${agent.emoji} ${agent.name}` : agent.name}
						</ChipButton>
					))}
					<Button variant="ghost" size="sm" icon="plus" onClick={() => navigate(settingsPath("agents/new"))}>
						{t("welcome.hatch")}
					</Button>
				</fieldset>
			) : null}
			<ul className="flex flex-col gap-3 w-full text-left text-body text-ink-muted">
				{FEATURES.map(({ icon, labelKey }) => (
					<li key={labelKey} className="flex items-start gap-3">
						<span className="flex h-[21px] items-center">
							<Icon name={icon} />
						</span>
						<span>{t(labelKey)}</span>
					</li>
				))}
			</ul>
		</div>
	);
}

export function NoProvidersCard(): VNode {
	const { t } = useTranslation("chat");
	return (
		<EmptyState
			icon="spark"
			title={<h2>{t("noProviders.title")}</h2>}
			action={
				<ButtonLink variant="primary" href={routes.providers || settingsPath("providers")}>
					{t("noProviders.goToLlms")}
				</ButtonLink>
			}
		>
			{t("noProviders.description")}
		</EmptyState>
	);
}
