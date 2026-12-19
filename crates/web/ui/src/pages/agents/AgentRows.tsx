// One row per agent, sub-agent and mode.

import type { VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { IconButton } from "../../components/ui/IconButton";
import { Avatar, ListRow } from "../../components/ui/List";
import { MenuButton, type MenuItem } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { formatNumber } from "../../format";
import { t } from "../../i18n";
import type { AgentPersona, ConfigPreset, ModePreset, WorkspacePromptFile } from "./agent-types";
import { modeText, presetText } from "./built-in-text";

function emojiAvatar(emoji: string | undefined): VNode | "agent" {
	return emoji ? <Avatar>{emoji}</Avatar> : "agent";
}

function RowMenu({ name, items }: { name: string; items: MenuItem[] }): VNode | null {
	if (items.length === 0) return null;
	const label = t("chat:a11y.actionsFor", { name });
	return <MenuButton label={label} getMenu={() => ({ label, items })} />;
}

// ── Chat agents ─────────────────────────────────────────────

function truncatedLine(file: WorkspacePromptFile): string {
	const name = typeof file.name === "string" ? file.name : t("agents:page.workspaceFile");
	const source = typeof file.source === "string" ? ` (${file.source})` : "";
	return t("agents:page.truncatedLine", {
		name: `${name}${source}`,
		count: formatNumber(Number(file.original_chars || 0)),
		limit: formatNumber(Number(file.limit_chars || 0)),
		truncated: formatNumber(Number(file.truncated_chars || 0)),
	});
}

interface AgentRowProps {
	agent: AgentPersona;
	isDefault: boolean;
	onEdit: (agent: AgentPersona) => void;
	onDelete: (agent: AgentPersona) => void;
	onSetDefault: (agent: AgentPersona) => void;
}

export function AgentRow({ agent, isDefault, onEdit, onDelete, onSetDefault }: AgentRowProps): VNode {
	const files = Array.isArray(agent.workspace_prompt_files) ? agent.workspace_prompt_files : [];
	const truncated = files.filter((file) => file?.truncated);
	const menu: MenuItem[] = [];
	if (!isDefault) {
		menu.push({
			id: "default",
			label: t("agents:page.setDefault"),
			icon: "star",
			onSelect: () => onSetDefault(agent),
		});
	}
	if (agent.id !== "main") {
		menu.push({
			id: "delete",
			label: t("common:actions.delete"),
			icon: "trash",
			danger: true,
			onSelect: () => onDelete(agent),
		});
	}
	const hasMenu = menu.length > 0;
	const hadMenu = useRef(hasMenu);
	useLayoutEffect(() => {
		// The main agent has no action left once it is the default: its menu goes, and the focus with it.
		if (hadMenu.current && !hasMenu && document.activeElement === document.body) {
			document.querySelector<HTMLElement>(`[data-agent-id="${agent.id}"] [data-opens="edit"]`)?.focus();
		}
		hadMenu.current = hasMenu;
	}, [hasMenu]);
	return (
		<ListRow
			data-agent-id={agent.id}
			leading={emojiAvatar(agent.emoji)}
			title={agent.name}
			badges={isDefault ? <Badge tone="accent">{t("agents:page.default")}</Badge> : null}
			meta={agent.theme}
			actions={
				<>
					<IconButton icon="edit" label={t("agents:page.edit")} data-opens="edit" onClick={() => onEdit(agent)} />
					<RowMenu name={agent.name} items={menu} />
				</>
			}
		>
			{truncated.length > 0 ? (
				<Notice tone="warn">
					{truncated.map((file) => (
						<div key={`${file.name}-${file.source}`}>{truncatedLine(file)}</div>
					))}
				</Notice>
			) : null}
		</ListRow>
	);
}

// ── Sub-agents ──────────────────────────────────────────────

function ProvenanceBadge({ provenance }: Pick<ConfigPreset, "provenance">): VNode | null {
	if (provenance === "built_in") return <Badge outline>{t("agents:page.builtIn")}</Badge>;
	if (provenance === "user_override") return <Badge>{t("agents:page.overridden")}</Badge>;
	if (provenance === "custom") return <Badge>{t("agents:page.custom")}</Badge>;
	return null;
}

interface PresetRowProps {
	preset: ConfigPreset;
	creating: boolean;
	onCreate: (preset: ConfigPreset) => void;
	onEdit: (preset: ConfigPreset) => void;
	onDelete: (preset: ConfigPreset) => void;
	onRevert: (preset: ConfigPreset) => void;
}

function presetMenu({ preset, onEdit, onDelete, onRevert }: PresetRowProps): MenuItem[] {
	const items: MenuItem[] = [];
	if (preset.provenance === "built_in") {
		items.push({
			id: "override",
			label: t("agents:page.override"),
			description: t("agents:page.overrideHint"),
			icon: "edit",
			onSelect: () => onEdit(preset),
		});
	} else if (preset.deletable && !preset.toml_backed) {
		items.push({ id: "edit", label: t("agents:page.edit"), icon: "edit", onSelect: () => onEdit(preset) });
	}
	if (preset.provenance === "user_override") {
		items.push({
			id: "revert",
			label: t("agents:page.revert"),
			icon: "rewind",
			danger: true,
			onSelect: () => onRevert(preset),
		});
	}
	if (preset.deletable) {
		items.push({
			id: "delete",
			label: t("common:actions.delete"),
			icon: "trash",
			danger: true,
			onSelect: () => onDelete(preset),
		});
	}
	return items;
}

export function PresetRow(props: PresetRowProps): VNode {
	const { preset, creating, onCreate } = props;
	const [expanded, setExpanded] = useState(false);
	const text = presetText(preset);
	return (
		<ListRow
			data-preset-id={preset.id}
			leading={emojiAvatar(preset.emoji)}
			title={text.name}
			badges={
				<>
					<ProvenanceBadge provenance={preset.provenance} />
					{preset.model ? <Badge outline>{preset.model}</Badge> : null}
				</>
			}
			meta={
				preset.description || text.theme ? (
					<>
						{preset.description ? <div className="text-ink">{preset.description}</div> : null}
						{text.theme ? <div>{text.theme}</div> : null}
					</>
				) : null
			}
			actions={
				<>
					<Button size="sm" busy={creating} onClick={() => onCreate(preset)}>
						{creating ? t("agents:page.adding") : t("agents:page.addToChat")}
					</Button>
					<RowMenu name={text.name} items={presetMenu(props)} />
				</>
			}
			onSelect={preset.toml ? () => setExpanded(!expanded) : undefined}
			expanded={preset.toml ? expanded : undefined}
		>
			{expanded && preset.toml ? <CodeBlock label="TOML" text={preset.toml} wrap className="max-h-50" /> : null}
		</ListRow>
	);
}

// ── Modes ───────────────────────────────────────────────────

export function ModeRow({ mode }: { mode: ModePreset }): VNode {
	const [expanded, setExpanded] = useState(false);
	const { name, description } = modeText(mode);
	return (
		<ListRow
			data-mode-id={mode.id}
			title={name || mode.id}
			badges={<Badge outline>{mode.id}</Badge>}
			meta={description}
			onSelect={() => setExpanded(!expanded)}
			expanded={expanded}
		>
			{expanded ? (
				<CodeBlock label={t("crons:heartbeat.promptTitle")} text={mode.prompt} wrap className="max-h-50" />
			) : null}
		</ListRow>
	);
}
