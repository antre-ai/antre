// ── Mod view renderer ────────────────────────────────────────
//
// Draws a mod's view tree with the app's own components. The vocabulary is
// closed (see types.ts): text is always text, styling is semantic (`tone`,
// `emphasis`), links are http(s) and open in a new tab after a confirmation,
// images are inline raster data. Unknown nodes render as an attributed
// placeholder.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge, type Tone as BadgeTone } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import type { ButtonVariant } from "../components/ui/button-class";
import { Checkbox, Switch } from "../components/ui/Checkbox";
import { CodeBlock } from "../components/ui/CodeBlock";
import { classNames } from "../components/ui/class-names";
import { Disclosure } from "../components/ui/Disclosure";
import { ExternalLink } from "../components/ui/ExternalLink";
import { TextField } from "../components/ui/Input";
import { KeyValue } from "../components/ui/KeyValue";
import { List } from "../components/ui/List";
import { Notice } from "../components/ui/Notice";
import { Progress } from "../components/ui/Progress";
import { Prose } from "../components/ui/Prose";
import { SelectField } from "../components/ui/Select";
import { EmptyState } from "../components/ui/States";
import { Table } from "../components/ui/Table";
import { TextAreaField } from "../components/ui/Textarea";
import { confirmAction } from "../confirm";
import { renderMarkdown } from "../helpers";
import { t } from "../i18n";
import { type Emphasis, isNode, type Tone, type UiEventPayload, type ViewNode } from "./types";

export interface ViewActions {
	/** Send an event to the mod; resolves when its reaction is applied. */
	onEvent: (event: UiEventPayload) => Promise<void>;
	/** Run one of the mod's commands (`commandLink`). */
	onCommand: (command: string) => void;
}

interface ModViewProps extends ViewActions {
	modName: string;
	view: ViewNode;
	busy: boolean;
}

const BADGE_TONES: Record<Tone, BadgeTone> = {
	neutral: "neutral",
	info: "info",
	success: "ok",
	warning: "warn",
	danger: "error",
};

const TEXT_TONES: Record<Exclude<Tone, "neutral">, string> = {
	info: "text-lake",
	success: "text-state-ok",
	warning: "text-state-warn",
	danger: "text-state-error",
};

const EMPHASIS_COLORS: Record<Emphasis, string> = {
	normal: "text-ink",
	strong: "text-ink-strong",
	muted: "text-ink-muted",
};

function textClass(tone: Tone = "neutral", emphasis: Emphasis = "normal"): string {
	const color = tone === "neutral" ? EMPHASIS_COLORS[emphasis] : TEXT_TONES[tone];
	return classNames("whitespace-pre-wrap break-words text-small", color, emphasis === "strong" && "font-medium");
}

const BUTTON_VARIANTS: Record<Tone, ButtonVariant> = {
	neutral: "neutral",
	info: "primary",
	success: "primary",
	warning: "neutral",
	danger: "danger",
};

/** Mod markdown: same sanitizer as chat, and images become plain links so a
 * view cannot make the browser fetch a remote URL by itself. */
function modMarkdown(text: string): string {
	return renderMarkdown(text.replace(/!\[/g, "["));
}

async function openLink(href: string): Promise<void> {
	if (!/^https?:\/\//i.test(href.trim())) return;
	if (
		!(await confirmAction({
			title: t("mods:view.openLink"),
			text: <span className="wrap-anywhere">{href}</span>,
			confirmLabel: t("common:actions.openLink"),
		}))
	)
		return;
	window.open(href, "_blank", "noopener,noreferrer");
}

type FormValues = Record<string, unknown>;

interface Ctx extends ViewActions {
	busy: boolean;
	modName: string;
	/** Inside a form: field values are collected instead of sent on change. */
	form: FormValues | null;
	setField: (name: string, value: unknown) => void;
}

function childKey(node: ViewNode, index: number): string {
	return ("key" in node && node.key) || `${node.type}-${index}`;
}

function Children({ nodes, ctx }: { nodes: ViewNode[]; ctx: Ctx }): VNode {
	return (
		<>
			{nodes.map((node, index) => (
				<Node key={childKey(node, index)} node={node} ctx={ctx} />
			))}
		</>
	);
}

function FormNode({ node, ctx }: { node: Extract<ViewNode, { type: "form" }>; ctx: Ctx }): VNode {
	const [values, setValues] = useState<FormValues>({});
	const inner: Ctx = {
		...ctx,
		form: values,
		setField: (name, value) => setValues((previous) => ({ ...previous, [name]: value })),
	};
	return (
		<form
			className="flex flex-col gap-3"
			onSubmit={(event) => {
				event.preventDefault();
				void ctx.onEvent({ action: node.submit.action, form: values });
			}}
		>
			<Children nodes={node.children} ctx={inner} />
			<div>
				<Button type="submit" size="sm" variant="primary" disabled={ctx.busy}>
					{node.submit.label}
				</Button>
			</div>
		</form>
	);
}

function TextFieldNode({ node, ctx }: { node: Extract<ViewNode, { type: "textField" }>; ctx: Ctx }): VNode {
	const [value, setValue] = useState(node.value ?? "");
	const onInput = (next: string) => {
		setValue(next);
		ctx.setField(node.name, next);
	};
	const common = {
		label: node.label,
		name: node.name,
		value,
		placeholder: node.placeholder ?? undefined,
		disabled: ctx.busy,
		onInput,
	};
	return node.multiline ? <TextAreaField {...common} rows={3} /> : <TextField {...common} />;
}

function ToggleNode({ node, ctx }: { node: Extract<ViewNode, { type: "toggle" }>; ctx: Ctx }): VNode {
	const [checked, setChecked] = useState(Boolean(node.value));
	const common = {
		label: node.label,
		checked,
		disabled: ctx.busy,
		onChange: (next: boolean) => {
			setChecked(next);
			ctx.setField(node.name, next);
			if (node.action && !ctx.form) void ctx.onEvent({ action: node.action, value: next });
		},
	};
	return ctx.form ? <Checkbox {...common} /> : <Switch {...common} side="start" />;
}

function SelectNode({ node, ctx }: { node: Extract<ViewNode, { type: "select" }>; ctx: Ctx }): VNode {
	const [value, setValue] = useState(node.value ?? node.options[0]?.value ?? "");
	return (
		<SelectField
			label={node.label}
			value={value}
			options={node.options}
			disabled={ctx.busy}
			onChange={(next) => {
				setValue(next);
				ctx.setField(node.name, next);
				if (node.action && !ctx.form) void ctx.onEvent({ action: node.action, value: next });
			}}
		/>
	);
}

interface TableRow {
	id: string;
	cells: Record<string, string>;
}

function hasLabelAbove(node: ViewNode): boolean {
	return isNode(node) && (node.type === "textField" || node.type === "select");
}

/** Beside a field, whose label is above its box, the rest is in the line of the box. */
function Row({ nodes, ctx }: { nodes: ViewNode[]; ctx: Ctx }): VNode {
	if (!nodes.some(hasLabelAbove))
		return (
			<div className="flex flex-row flex-wrap items-center gap-2 min-w-0">
				<Children nodes={nodes} ctx={ctx} />
			</div>
		);
	return (
		<div className="flex flex-row flex-wrap items-end gap-2 min-w-0">
			{nodes.map((child, index) => {
				const key = childKey(child, index);
				return hasLabelAbove(child) ? (
					<Node key={key} node={child} ctx={ctx} />
				) : (
					<div key={key} className="flex min-h-(--control-m) min-w-0 items-center">
						<Node node={child} ctx={ctx} />
					</div>
				);
			})}
		</div>
	);
}

function Node({ node, ctx }: { node: ViewNode; ctx: Ctx }): VNode | null {
	if (!isNode(node)) return <Unsupported original="?" modName={ctx.modName} />;
	switch (node.type) {
		case "stack":
			return (
				<div className="flex flex-col gap-2 min-w-0">
					<Children nodes={node.children} ctx={ctx} />
				</div>
			);
		case "row":
			return <Row nodes={node.children} ctx={ctx} />;
		case "section":
			return node.collapsible ? (
				<Disclosure label={node.title} defaultOpen>
					<Children nodes={node.children} ctx={ctx} />
				</Disclosure>
			) : (
				<section className="flex flex-col gap-2">
					<h3 className="side-section__title">{node.title}</h3>
					<Children nodes={node.children} ctx={ctx} />
				</section>
			);
		case "divider":
			return <hr className="border-line" />;
		case "text":
			return <p className={textClass(node.tone, node.emphasis)}>{node.text}</p>;
		case "markdown":
			return (
				// renderMarkdown escapes raw HTML and sanitizes link targets, as for chat messages.
				// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized by renderMarkdown
				<Prose size="sm" dangerouslySetInnerHTML={{ __html: modMarkdown(node.text) }}>
					{null}
				</Prose>
			);
		case "code":
			return <CodeBlock label={node.language || t("mods:view.code")} text={node.code} />;
		case "badge":
			return (
				<div className="flex min-w-0">
					<Badge tone={BADGE_TONES[node.tone ?? "neutral"]}>{node.text}</Badge>
				</div>
			);
		case "progress":
			return <Progress label={node.label || ctx.modName} hideLabel={!node.label} value={node.value * 100} />;
		case "keyValue":
			return <KeyValue items={node.items} />;
		case "list":
			return (
				<List className="divide-y divide-line">
					{node.items.map((item, index) => (
						<li key={("key" in item && item.key) || index} className="min-w-0 px-3 py-2">
							<Node node={item} ctx={ctx} />
						</li>
					))}
				</List>
			);
		case "table":
			return (
				<Table
					label={ctx.modName}
					columns={node.columns.map((column) => ({
						id: column.key,
						header: column.label,
						cell: (row: TableRow) => row.cells[column.key] ?? "",
					}))}
					rows={node.rows.map((cells, index) => ({ id: String(index), cells }))}
					rowKey={(row) => row.id}
				/>
			);
		case "image":
			return /^data:image\/(png|jpeg|gif|webp);base64,/.test(node.src) ? (
				<img src={node.src} alt={node.alt} className="max-w-full rounded-corner-m" />
			) : null;
		case "empty":
			return <EmptyState compact title={node.text} />;
		case "button":
			return (
				<Button
					size="sm"
					variant={BUTTON_VARIANTS[node.tone ?? "neutral"]}
					disabled={ctx.busy}
					onClick={() => void ctx.onEvent({ action: node.action })}
				>
					{node.label}
				</Button>
			);
		case "textField":
			return <TextFieldNode node={node} ctx={ctx} />;
		case "toggle":
			return <ToggleNode node={node} ctx={ctx} />;
		case "select":
			return <SelectNode node={node} ctx={ctx} />;
		case "form":
			return <FormNode node={node} ctx={ctx} />;
		case "link":
			return (
				<ExternalLink
					href={node.href}
					className="text-small"
					onClick={(event) => {
						event.preventDefault();
						void openLink(node.href);
					}}
				>
					{node.text}
				</ExternalLink>
			);
		case "commandLink":
			return (
				<Button size="sm" variant="ghost" onClick={() => ctx.onCommand(node.command)}>
					{node.text}
				</Button>
			);
		case "unsupported":
			return <Unsupported original={node.original} modName={ctx.modName} />;
	}
}

function Unsupported({ original, modName }: { original: string; modName: string }): VNode {
	return (
		<Notice tone="neutral" compact className="mod-view-unsupported">
			{t("mods:view.unsupported", { mod: modName, type: original })}
		</Notice>
	);
}

export function ModView({ modName, view, busy, onEvent, onCommand }: ModViewProps): VNode {
	const ctx: Ctx = { busy, modName, onEvent, onCommand, form: null, setField: () => undefined };
	return (
		<div className="mod-view flex flex-col gap-2 min-w-0" aria-busy={busy}>
			<Node node={view} ctx={ctx} />
		</div>
	);
}
