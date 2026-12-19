import { type Signal, signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { FlowSteps } from "../components/FlowSteps";
import { RichText } from "../components/RichText";
import { SettingsHint } from "../components/SettingsHint";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Actions, PageHeader } from "../components/ui/Card";
import { Switch } from "../components/ui/Checkbox";
import { CopyButton } from "../components/ui/CopyButton";
import { Disclosure } from "../components/ui/Disclosure";
import { ExternalLink } from "../components/ui/ExternalLink";
import { useUniqueId } from "../components/ui/hooks";
import { KeyValue, type KeyValueItem } from "../components/ui/KeyValue";
import { Avatar, List, ListRow } from "../components/ui/List";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { PathText } from "../components/ui/PathText";
import { Prose } from "../components/ui/Prose";
import { SaveButton } from "../components/ui/SaveButton";
import { EmptyState, Loading } from "../components/ui/States";
import { TabBar, TabPanel } from "../components/ui/Tabs";
import { TextAreaField } from "../components/ui/Textarea";
import { onEvent } from "../events";
import { formatDuration } from "../format";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { showToast } from "../ui";

interface Hook {
	name: string;
	description?: string;
	emoji?: string;
	enabled: boolean;
	eligible: boolean;
	source: string;
	source_path: string;
	events: string[];
	command?: string;
	priority: number;
	timeout: number;
	body: string;
	body_html?: string;
	call_count: number;
	failure_count: number;
	avg_latency_ms: number;
	missing_os: boolean;
	missing_bins: string[];
	missing_env: string[];
	missing_files?: string[];
	broken?: string;
	/** Why the gateway holds the hook back until someone approves its files: `new`, `changed` or `unreadable`. */
	needs_approval?: string | null;
}

const hooks = signal<Hook[]>([]);
const loading = signal(true);
const listError = signal<string | null>(null);

function showHooks(list: Hook[]): void {
	hooks.value = list;
	listError.value = null;
}

async function listOverHttp(): Promise<Hook[] | null> {
	try {
		const res = await fetch("/api/hooks");
		return res.ok ? ((await res.json()) as { hooks?: Hook[] } | null)?.hooks || [] : null;
	} catch {
		return null;
	}
}

async function refreshHooks(): Promise<void> {
	loading.value = true;
	const list = await listOverHttp();
	if (list) showHooks(list);
	else {
		const res = await sendRpc<{ hooks?: Hook[] }>("hooks.list", {});
		if (res.ok) showHooks(res.payload?.hooks || []);
		else listError.value = res.error?.message || t("common:errors.unknown");
	}
	loading.value = false;
}

/** Enabling a hook that was held back also approves what is in its folder now. */
async function setEnabled(hook: Hook, enabled: boolean): Promise<void> {
	const res = await sendRpc(enabled ? "hooks.enable" : "hooks.disable", { name: hook.name });
	if (res.ok) showToast(t(enabled ? "hooks:hookEnabled" : "hooks:hookDisabled", { name: hook.name }), "success");
	else
		showToast(
			t("hooks:failedAction", { name: hook.name, error: res.error?.message || t("common:errors.unknown") }),
			"error",
		);
}

function StatusBadge({ hook }: { hook: Hook }): VNode {
	if (hook.needs_approval) {
		return (
			<Badge size="sm" tone="warn">
				{t("hooks:statusNeedsApproval")}
			</Badge>
		);
	}
	if (hook.broken || hook.missing_files?.length) {
		return (
			<Badge size="sm" tone="error">
				{t("hooks:statusBroken")}
			</Badge>
		);
	}
	if (!hook.eligible) {
		return (
			<Badge size="sm" tone="warn">
				{t("hooks:statusIneligible")}
			</Badge>
		);
	}
	if (!hook.enabled) return <Badge size="sm">{t("common:status.disabled")}</Badge>;
	return (
		<Badge size="sm" tone="ok">
			{t("common:status.enabled")}
		</Badge>
	);
}

/** The sources of `DiscoveredHookInfo`, set in `crates/gateway/src/server/{hooks,plugin_hooks}.rs`. */
function sourceLabel(source: string): string {
	const labels: Record<string, string> = {
		project: t("hooks:sourceProject"),
		user: t("hooks:sourceUser"),
		builtin: t("hooks:sourceBuiltin"),
		bundled: t("hooks:sourceBundled"),
		config: t("hooks:sourceConfig"),
		mod: t("hooks:sourceMod"),
		plugin: t("hooks:sourcePlugin"),
	};
	return labels[source] ?? source;
}

function approvalReason(reason: string): string {
	if (reason === "changed") return t("hooks:needsApprovalChanged");
	return reason === "unreadable" ? t("hooks:needsApprovalUnreadable") : t("hooks:needsApprovalNew");
}

/** Why the hook does not run. */
function problems(hook: Hook): string[] {
	const found: string[] = [];
	if (hook.missing_os) found.push(t("hooks:missingOs"));
	if (hook.missing_bins.length > 0) found.push(t("hooks:missingBins", { bins: hook.missing_bins.join(", ") }));
	if (hook.missing_env.length > 0) found.push(t("hooks:missingEnv", { vars: hook.missing_env.join(", ") }));
	if (hook.missing_files?.length) found.push(t("hooks:missingFiles", { files: hook.missing_files.join(", ") }));
	if (hook.broken) found.push(t("hooks:brokenReason", { reason: hook.broken }));
	return found;
}

function commandFact(hook: Hook): KeyValueItem[] {
	return hook.command ? [{ label: t("hooks:commandLabel"), value: hook.command, mono: true }] : [];
}

function pathFact(hook: Hook): KeyValueItem {
	const label = t("hooks:pathLabel");
	return {
		label,
		// One line: the path gives up its beginning before the button goes below it.
		value: (
			<span className="flex min-w-0 max-w-full items-center gap-2">
				<PathText path={hook.source_path} />
				<CopyButton iconOnly text={hook.source_path} label={`${t("common:actions.copy")} ${label}`} />
			</span>
		),
		mono: true,
	};
}

/** Off until someone approves it. What would run is shown with the button, not only in the opened row. */
function ApprovalNotice({ hook, reason, busy, onApprove }: ApprovalNoticeProps): VNode {
	return (
		<Notice
			tone="warn"
			actions={
				<Button size="sm" busy={busy} onClick={onApprove}>
					{t("hooks:approve")}
				</Button>
			}
		>
			<p>{approvalReason(reason)}</p>
			<KeyValue items={[...commandFact(hook), pathFact(hook)]} className="mt-2" />
		</Notice>
	);
}

interface ApprovalNoticeProps {
	hook: Hook;
	reason: string;
	busy: boolean;
	onApprove: () => void;
}

/** A hook held back has its command and its path in the notice above. */
function HookFacts({ hook }: { hook: Hook }): VNode {
	const held = Boolean(hook.needs_approval);
	const events = hook.events.map((event) => (
		<Badge key={event} size="sm" outline>
			{event}
		</Badge>
	));
	return (
		<KeyValue
			items={[
				{ label: t("hooks:eventsLabel"), value: events },
				...(held ? [] : commandFact(hook)),
				{ label: t("hooks:priorityLabel"), value: hook.priority },
				...(hook.timeout > 0 ? [{ label: t("hooks:timeoutLabel"), value: formatDuration(hook.timeout * 1000) }] : []),
				...(held ? [] : [pathFact(hook)]),
			]}
		/>
	);
}

/** Safe: HTML the gateway makes from Markdown (pulldown-cmark), not browser input. */
function HookProse({ html }: { html: string }): VNode {
	return (
		<Prose size="sm" dangerouslySetInnerHTML={{ __html: html }}>
			{null}
		</Prose>
	);
}

type HookTab = "preview" | "source";

interface HookDraft {
	editContent: Signal<string>;
	dirty: Signal<boolean>;
	tab: Signal<HookTab>;
}

/** What is being written in the file of a hook. Its row holds it, so that closing the row loses nothing. */
function useHookDraft(hook: Hook): HookDraft {
	const editContent = useSignal(hook.body);
	const dirty = useSignal(false);
	const tab = useSignal<HookTab>("preview");

	// Reset content when hook body changes (e.g. after reload).
	useEffect(() => {
		editContent.value = hook.body;
		dirty.value = false;
	}, [hook.body]);

	return { editContent, dirty, tab };
}

interface HookBodyProps {
	hook: Hook;
	draft: HookDraft;
}

/** The documentation of a hook, and the file it comes from. */
function HookEditor({ hook, draft }: HookBodyProps): VNode {
	const { editContent, dirty, tab } = draft;
	const tabs = useUniqueId();
	const saving = useSignal(false);

	async function handleSave(): Promise<void> {
		saving.value = true;
		const res = await sendRpc("hooks.save", {
			name: hook.name,
			content: editContent.value,
		});
		saving.value = false;
		if (res?.ok) {
			dirty.value = false;
			showToast(t("hooks:savedHook", { name: hook.name }), "success");
		} else {
			showToast(
				t("hooks:failedToSave", { name: hook.name, error: res?.error?.message || t("common:errors.unknown") }),
				"error",
			);
		}
	}

	return (
		<>
			<div>
				<TabBar
					label={hook.name}
					idBase={tabs}
					active={tab.value}
					tabs={[
						{ id: "preview", label: t("hooks:tabPreview") },
						{ id: "source", label: t("hooks:tabSource") },
					]}
					onChange={(id) => {
						tab.value = id;
					}}
				/>
				<TabPanel idBase={tabs} tab={tab.value} className="pt-3">
					{tab.value === "source" ? (
						<TextAreaField
							mono
							hideLabel
							label={t("hooks:tabSource")}
							rows={16}
							value={editContent.value}
							onInput={(value) => {
								editContent.value = value;
								dirty.value = value !== hook.body;
							}}
						/>
					) : hook.body_html ? (
						<div className="max-h-100 overflow-y-auto">
							<HookProse html={hook.body_html} />
						</div>
					) : (
						<EmptyState compact title={t("hooks:noDocumentation")} />
					)}
				</TabPanel>
			</div>
			{dirty.value ? (
				<Actions>
					<SaveButton size="sm" saving={saving.value} onClick={handleSave} />
				</Actions>
			) : null}
		</>
	);
}

/** What is known of a hook besides its facts: its file, or where it comes from when it has none. */
function HookBody({ hook, draft }: HookBodyProps): VNode {
	if (hook.source === "builtin") {
		return (
			<div className="an-type-small">
				<ExternalLink href={`https://github.com/antre-ai/antre/blob/main/${hook.source_path}`}>
					{t("hooks:viewSourceOnGitHub")}
				</ExternalLink>
			</div>
		);
	}
	if (hook.source === "config" || hook.source === "mod") {
		return (
			<p className="an-type-small text-ink-muted">
				{hook.source === "config" ? (
					<RichText text={t("hooks:configHook")} />
				) : (
					<SettingsHint text={t("hooks:modHook")} section="mods" />
				)}
			</p>
		);
	}
	if (hook.source === "plugin") {
		return (
			<>
				<p className="an-type-small text-ink-muted">
					<SettingsHint text={t("hooks:pluginHook")} section="mods" />
				</p>
				{hook.body_html ? <HookProse html={hook.body_html} /> : null}
			</>
		);
	}
	return <HookEditor hook={hook} draft={draft} />;
}

/** Turns a hook on or off. One that cannot run keeps a button: it tries again once its cause is fixed. */
function HookSwitch({ hook, busy, onChange }: HookSwitchProps): VNode | null {
	if (hook.source === "builtin" || hook.needs_approval) return null;
	if (hook.eligible && !hook.broken) {
		return <Switch hideLabel label={hook.name} checked={hook.enabled} busy={busy} onChange={onChange} />;
	}
	return (
		<Button size="sm" busy={busy} onClick={() => onChange(!hook.enabled)}>
			{hook.enabled ? t("common:actions.disable") : t("common:actions.enable")}
		</Button>
	);
}

interface HookSwitchProps {
	hook: Hook;
	busy: boolean;
	onChange: (enabled: boolean) => void;
}

function HookRow({ hook }: { hook: Hook }): VNode {
	const expanded = useSignal(false);
	const changing = useSignal(false);
	const draft = useHookDraft(hook);
	const called = hook.enabled && hook.call_count > 0;
	const found = problems(hook);
	const stats = called
		? [
				t("hooks:callCount", { count: hook.call_count }),
				hook.avg_latency_ms > 0 ? t("hooks:avgLatency", { value: formatDuration(hook.avg_latency_ms) }) : "",
			]
		: [];

	async function change(enabled: boolean): Promise<void> {
		changing.value = true;
		await setEnabled(hook, enabled);
		changing.value = false;
	}

	return (
		<ListRow
			leading={hook.emoji && hook.source !== "builtin" ? <Avatar>{hook.emoji}</Avatar> : "hook"}
			title={hook.name}
			badges={
				<>
					<StatusBadge hook={hook} />
					<Badge size="sm">{sourceLabel(hook.source)}</Badge>
					{called && hook.failure_count > 0 ? (
						<Badge size="sm" tone="error">
							{t("hooks:failedCount", { count: hook.failure_count })}
						</Badge>
					) : null}
					{draft.dirty.value && !expanded.value ? (
						<Badge size="sm" tone="warn">
							{t("hooks:notSaved")}
						</Badge>
					) : null}
				</>
			}
			meta={
				<>
					{hook.description ? <div>{hook.description}</div> : null}
					{called ? <div>{stats.filter(Boolean).join(" · ")}</div> : null}
				</>
			}
			error={found.join(" · ")}
			actions={<HookSwitch hook={hook} busy={changing.value} onChange={change} />}
			expanded={expanded.value}
			onSelect={() => {
				expanded.value = !expanded.value;
			}}
		>
			{hook.needs_approval || expanded.value ? (
				<div className="flex flex-col gap-4 py-1">
					{hook.needs_approval ? (
						<ApprovalNotice
							hook={hook}
							reason={hook.needs_approval}
							busy={changing.value}
							onApprove={() => change(true)}
						/>
					) : null}
					{expanded.value ? (
						<>
							<HookFacts hook={hook} />
							<HookBody hook={hook} draft={draft} />
						</>
					) : null}
				</div>
			) : null}
		</ListRow>
	);
}

function HooksPageComponent(): VNode {
	useEffect(() => {
		refreshHooks();
		const off = onEvent("hooks.status", (payload: unknown) => {
			const data = payload as { hooks?: Hook[] };
			if (data?.hooks) showHooks(data.hooks);
			else refreshHooks();
		});
		return off;
	}, []);

	async function handleReload(): Promise<void> {
		loading.value = true;
		const res = await sendRpc("hooks.reload", {});
		if (res?.ok) showToast(t("hooks:hooksReloaded"), "success");
		else showToast(t("hooks:reloadFailed", { error: res?.error?.message || t("common:errors.unknown") }), "error");
		await refreshHooks();
	}

	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("hooks:title")}
					subtitle={<RichText text={t("hooks:intro")} />}
					actions={
						<Button icon="refresh" busy={loading.value} onClick={handleReload}>
							{loading.value ? t("hooks:reloading") : t("hooks:reload")}
						</Button>
					}
				/>
				<Disclosure label={t("hooks:howItWorks")}>
					<div className="flex flex-col gap-2">
						<FlowSteps steps={[t("hooks:flowEvent"), t("hooks:flowHookScript"), t("hooks:flowResult")]} />
						<p className="an-type-small text-ink-muted">
							<RichText text={t("hooks:howItWorksText")} />
						</p>
					</div>
				</Disclosure>
				{listError.value ? (
					<Notice
						tone="error"
						title={t("hooks:listFailed")}
						actions={
							<Button size="sm" busy={loading.value} onClick={refreshHooks}>
								{t("common:actions.retry")}
							</Button>
						}
					>
						{listError.value}
					</Notice>
				) : null}
				{hooks.value.length > 0 ? (
					<List label={t("hooks:title")}>
						{hooks.value.map((hook) => (
							<HookRow key={hook.name} hook={hook} />
						))}
					</List>
				) : listError.value ? null : loading.value ? (
					<Loading block label={t("hooks:loadingHooks")} />
				) : (
					<EmptyState icon="hook" title={t("hooks:emptyTitle")}>
						<RichText text={t("hooks:emptyState")} />
					</EmptyState>
				)}
			</Page>
		</div>
	);
}

let _hooksContainer: HTMLElement | null = null;

export function initHooks(container: HTMLElement): void {
	_hooksContainer = container;
	container.style.cssText = "flex-direction:column;padding:0;overflow:hidden;";
	render(<HooksPageComponent />, container);
}

export function teardownHooks(): void {
	if (_hooksContainer) render(null, _hooksContainer);
	_hooksContainer = null;
}
