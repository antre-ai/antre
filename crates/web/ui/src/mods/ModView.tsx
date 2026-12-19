// ── Mod view renderer ────────────────────────────────────────
//
// Draws a mod's view tree with the app's own components. The vocabulary is
// closed (see types.ts): text is always text, styling is semantic (`tone`,
// `emphasis`), links are http(s) and open in a new tab after a confirmation,
// images are inline raster data. Unknown nodes render as an attributed
// placeholder.

import { type ComponentChildren, Fragment, type VNode } from "preact";
import { useState } from "preact/hooks";
import { confirmAction } from "../confirm";
import { renderMarkdown } from "../helpers";
import { t } from "../i18n";
import { targetChecked, targetValue } from "../typed-events";
import { isNode, type Tone, type UiEventPayload, type ViewNode } from "./types";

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

const BADGE_TONES: Record<Tone, string> = {
	neutral: "an-badge an-badge--outline",
	info: "an-badge an-badge--info",
	success: "an-badge an-badge--ok",
	warning: "an-badge an-badge--warn",
	danger: "an-badge an-badge--error",
};

const TEXT_TONES: Record<Tone, string> = {
	neutral: "",
	info: "text-[var(--accent)]",
	success: "text-[var(--ok,var(--accent))]",
	warning: "text-[var(--warn,var(--text))]",
	danger: "text-[var(--error)]",
};

const BUTTON_TONES: Record<Tone, string> = {
	neutral: "an-btn an-btn--sm",
	info: "an-btn an-btn--sm an-btn--primary",
	success: "an-btn an-btn--sm an-btn--primary",
	warning: "an-btn an-btn--sm",
	danger: "an-btn an-btn--sm an-btn--danger",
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

function Children({ nodes, ctx }: { nodes: ViewNode[]; ctx: Ctx }): VNode {
	return (
		<>
			{nodes.map((node, index) => (
				<Node key={("key" in node && node.key) || `${node.type}-${index}`} node={node} ctx={ctx} />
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
			className="flex flex-col gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				void ctx.onEvent({ action: node.submit.action, form: values });
			}}
		>
			<Children nodes={node.children} ctx={inner} />
			<div>
				<button type="submit" className="an-btn an-btn--sm an-btn--primary" disabled={ctx.busy}>
					{node.submit.label}
				</button>
			</div>
		</form>
	);
}

function Field({ label, children }: { label: string; children: ComponentChildren }): VNode {
	return (
		<label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
			<span>{label}</span>
			{children}
		</label>
	);
}

function TextFieldNode({ node, ctx }: { node: Extract<ViewNode, { type: "textField" }>; ctx: Ctx }): VNode {
	const [value, setValue] = useState(node.value ?? "");
	const onInput = (next: string) => {
		setValue(next);
		ctx.setField(node.name, next);
	};
	const common = {
		name: node.name,
		value,
		placeholder: node.placeholder ?? undefined,
		disabled: ctx.busy,
		className: "an-input text-sm",
		"aria-label": node.label,
	};
	return (
		<Field label={node.label}>
			{node.multiline ? (
				<textarea {...common} rows={3} onInput={(event) => onInput(targetValue(event))} />
			) : (
				<input {...common} type="text" onInput={(event) => onInput(targetValue(event))} />
			)}
		</Field>
	);
}

function ToggleNode({ node, ctx }: { node: Extract<ViewNode, { type: "toggle" }>; ctx: Ctx }): VNode {
	const [checked, setChecked] = useState(Boolean(node.value));
	return (
		<label className="flex items-center gap-2 text-sm text-[var(--text)]">
			<input
				type="checkbox"
				className="an-check"
				checked={checked}
				disabled={ctx.busy}
				onChange={(event) => {
					const next = targetChecked(event);
					setChecked(next);
					ctx.setField(node.name, next);
					if (node.action && !ctx.form) void ctx.onEvent({ action: node.action, value: next });
				}}
			/>
			<span>{node.label}</span>
		</label>
	);
}

function SelectNode({ node, ctx }: { node: Extract<ViewNode, { type: "select" }>; ctx: Ctx }): VNode {
	const [value, setValue] = useState(node.value ?? node.options[0]?.value ?? "");
	return (
		<Field label={node.label}>
			<select
				className="an-select text-sm"
				value={value}
				disabled={ctx.busy}
				aria-label={node.label}
				onChange={(event) => {
					const next = targetValue(event);
					setValue(next);
					ctx.setField(node.name, next);
					if (node.action && !ctx.form) void ctx.onEvent({ action: node.action, value: next });
				}}
			>
				{node.options.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
		</Field>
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
			return (
				<div className="flex flex-row flex-wrap items-center gap-2 min-w-0">
					<Children nodes={node.children} ctx={ctx} />
				</div>
			);
		case "section":
			return node.collapsible ? (
				<details open className="flex flex-col gap-2">
					<summary className="text-sm font-medium text-[var(--text-strong)] cursor-pointer">{node.title}</summary>
					<div className="flex flex-col gap-2 mt-2">
						<Children nodes={node.children} ctx={ctx} />
					</div>
				</details>
			) : (
				<section className="flex flex-col gap-2">
					<h3 className="text-sm font-medium text-[var(--text-strong)] m-0">{node.title}</h3>
					<Children nodes={node.children} ctx={ctx} />
				</section>
			);
		case "divider":
			return <hr className="an-hr" />;
		case "text": {
			const emphasis =
				node.emphasis === "strong"
					? "font-medium text-[var(--text-strong)]"
					: node.emphasis === "muted"
						? "text-[var(--muted)]"
						: "";
			return (
				<p className={`text-sm m-0 whitespace-pre-wrap break-words ${emphasis} ${TEXT_TONES[node.tone ?? "neutral"]}`}>
					{node.text}
				</p>
			);
		}
		case "markdown":
			// renderMarkdown escapes raw HTML and sanitizes link targets, as for chat messages.
			// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized by renderMarkdown
			return <div className="an-prose text-sm" dangerouslySetInnerHTML={{ __html: modMarkdown(node.text) }} />;
		case "code":
			return (
				<pre className="an-code text-xs overflow-x-auto m-0">
					<code data-lang={node.language ?? undefined}>{node.code}</code>
				</pre>
			);
		case "badge":
			return <span className={BADGE_TONES[node.tone ?? "neutral"]}>{node.text}</span>;
		case "progress":
			return (
				<div className="flex flex-col gap-1">
					{node.label ? <span className="text-xs text-[var(--muted)]">{node.label}</span> : null}
					<progress className="w-full" max={1} value={node.value} />
				</div>
			);
		case "keyValue":
			return (
				<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm m-0">
					{node.items.map((item, index) => (
						<Fragment key={`${item.label}-${index}`}>
							<dt className="text-[var(--muted)]">{item.label}</dt>
							<dd className="m-0 break-words">{item.value}</dd>
						</Fragment>
					))}
				</dl>
			);
		case "list":
			return (
				<div className="an-list">
					<ul className="flex flex-col gap-1 m-0 pl-4 list-none">
						{node.items.map((item, index) => (
							<li key={("key" in item && item.key) || index}>
								<Node node={item} ctx={ctx} />
							</li>
						))}
					</ul>
				</div>
			);
		case "table":
			return (
				<div className="overflow-x-auto">
					<table className="an-table text-sm w-full">
						<thead>
							<tr>
								{node.columns.map((column) => (
									<th key={column.key}>{column.label}</th>
								))}
							</tr>
						</thead>
						<tbody>
							{node.rows.map((row, index) => (
								<tr key={index}>
									{node.columns.map((column) => (
										<td key={column.key}>{row[column.key] ?? ""}</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			);
		case "image":
			return /^data:image\/(png|jpeg|gif|webp);base64,/.test(node.src) ? (
				<img src={node.src} alt={node.alt} className="max-w-full rounded" />
			) : null;
		case "empty":
			return <div className="an-empty text-sm text-[var(--muted)]">{node.text}</div>;
		case "button":
			return (
				<button
					type="button"
					className={BUTTON_TONES[node.tone ?? "neutral"]}
					disabled={ctx.busy}
					onClick={() => void ctx.onEvent({ action: node.action })}
				>
					{node.label}
				</button>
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
				<a
					href={node.href}
					className="text-sm text-[var(--accent)] underline"
					rel="noopener noreferrer"
					onClick={(event) => {
						event.preventDefault();
						void openLink(node.href);
					}}
				>
					{node.text}
				</a>
			);
		case "commandLink":
			return (
				<button type="button" className="an-btn an-btn--ghost an-btn--sm" onClick={() => ctx.onCommand(node.command)}>
					{node.text}
				</button>
			);
		case "unsupported":
			return <Unsupported original={node.original} modName={ctx.modName} />;
	}
}

function Unsupported({ original, modName }: { original: string; modName: string }): VNode {
	return (
		<div className="mod-view-unsupported text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded px-2 py-1">
			{t("mods:view.unsupported", { mod: modName, type: original })}
		</div>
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
