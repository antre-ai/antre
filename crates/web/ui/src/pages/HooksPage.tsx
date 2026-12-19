import { signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { FlowSteps } from "../components/FlowSteps";
import { RichText } from "../components/RichText";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Actions, Card, PageHeader } from "../components/ui/Card";
import { ExternalLink } from "../components/ui/ExternalLink";
import { useUniqueId } from "../components/ui/hooks";
import { KeyValue } from "../components/ui/KeyValue";
import { Avatar, List, ListRow } from "../components/ui/List";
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
}

const hooks = signal<Hook[]>([]);
const loading = signal(false);

async function refreshHooks(): Promise<void> {
	loading.value = true;
	try {
		const res = await fetch("/api/hooks");
		if (res.ok) {
			const data = await res.json();
			hooks.value = data?.hooks || [];
		}
	} catch {
		const rpc = await sendRpc("hooks.list", {});
		if (rpc.ok) hooks.value = (rpc.payload as { hooks?: Hook[] })?.hooks || [];
	}
	loading.value = false;
}

function StatusBadge({ hook }: { hook: Hook }): VNode {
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
			{t("hooks:statusActive")}
		</Badge>
	);
}

function sourceLabel(source: string): string {
	if (source === "project") return t("hooks:sourceProject");
	if (source === "user") return t("hooks:sourceUser");
	return source === "builtin" ? t("hooks:sourceBuiltin") : source;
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

function HookFacts({ hook }: { hook: Hook }): VNode {
	const events = hook.events.map((event) => (
		<Badge key={event} size="sm" outline>
			{event}
		</Badge>
	));
	return (
		<KeyValue
			items={[
				{ label: t("hooks:eventsLabel"), value: events },
				...(hook.command ? [{ label: t("hooks:commandLabel"), value: hook.command, mono: true }] : []),
				{ label: t("hooks:priorityLabel"), value: hook.priority },
				{ label: t("hooks:timeoutLabel"), value: formatDuration(hook.timeout * 1000) },
				{
					label: t("hooks:pathLabel"),
					value: <PathText path={hook.source_path} />,
					mono: true,
					copy: hook.source_path,
				},
			]}
		/>
	);
}

type HookTab = "preview" | "source";

/** The documentation of a hook, and the file it comes from. */
function HookEditor({ hook }: { hook: Hook }): VNode {
	const tabs = useUniqueId();
	const editContent = useSignal(hook.body);
	const saving = useSignal(false);
	const dirty = useSignal(false);
	const tab = useSignal<HookTab>("preview");

	// Reset content when hook body changes (e.g. after reload).
	useEffect(() => {
		editContent.value = hook.body;
		dirty.value = false;
	}, [hook.body]);

	async function handleEnableDisable(): Promise<void> {
		const method = hook.enabled ? "hooks.disable" : "hooks.enable";
		const res = await sendRpc(method, { name: hook.name });
		if (res?.ok) {
			showToast(t(hook.enabled ? "hooks:hookDisabled" : "hooks:hookEnabled", { name: hook.name }), "success");
		} else {
			showToast(t("hooks:failedAction", { error: res?.error?.message || t("hooks:unknownError") }), "error");
		}
	}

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
			showToast(t("hooks:failedToSave", { error: res?.error?.message || t("hooks:unknownError") }), "error");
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
							{/* Safe: HTML the gateway makes from HOOK.md (pulldown-cmark), not browser input. */}
							<Prose size="sm" dangerouslySetInnerHTML={{ __html: hook.body_html }}>
								{null}
							</Prose>
						</div>
					) : (
						<EmptyState compact title={t("hooks:noDocumentation")} />
					)}
				</TabPanel>
			</div>
			<Actions>
				<Button size="sm" onClick={handleEnableDisable}>
					{hook.enabled ? t("common:actions.disable") : t("common:actions.enable")}
				</Button>
				{dirty.value ? <SaveButton size="sm" saving={saving.value} onClick={handleSave} /> : null}
			</Actions>
		</>
	);
}

function HookRow({ hook }: { hook: Hook }): VNode {
	const expanded = useSignal(false);
	const called = hook.enabled && hook.call_count > 0;
	const found = problems(hook);
	const stats = called
		? [
				t("hooks:callCount", { count: hook.call_count }),
				hook.avg_latency_ms > 0 ? t("hooks:avgLatency", { value: formatDuration(hook.avg_latency_ms) }) : "",
			]
		: [];
	return (
		<ListRow
			leading={hook.emoji ? <Avatar>{hook.emoji}</Avatar> : "hook"}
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
				</>
			}
			meta={
				<>
					{hook.description ? <div>{hook.description}</div> : null}
					{called ? <div>{stats.filter(Boolean).join(" · ")}</div> : null}
				</>
			}
			error={found.join(" \u2022 ")}
			expanded={expanded.value}
			onSelect={() => {
				expanded.value = !expanded.value;
			}}
		>
			{expanded.value ? (
				<div className="flex flex-col gap-4 py-1">
					<HookFacts hook={hook} />
					{hook.source === "builtin" ? (
						<div className="an-type-small">
							<ExternalLink href={`https://github.com/antre-ai/antre/blob/main/${hook.source_path}`}>
								{t("hooks:viewSourceOnGitHub")}
							</ExternalLink>
						</div>
					) : (
						<HookEditor hook={hook} />
					)}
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
			if (data?.hooks) {
				hooks.value = data.hooks;
			} else {
				refreshHooks();
			}
		});
		return off;
	}, []);

	async function handleReload(): Promise<void> {
		loading.value = true;
		const res = await sendRpc("hooks.reload", {});
		if (res?.ok) {
			showToast(t("hooks:hooksReloaded"), "success");
		} else {
			showToast(t("hooks:reloadFailed", { error: res?.error?.message || t("hooks:unknownError") }), "error");
		}
		loading.value = false;
	}

	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("hooks:title")}
					actions={
						<Button icon="refresh" busy={loading.value} onClick={handleReload}>
							{loading.value ? t("hooks:reloading") : t("common:actions.reload")}
						</Button>
					}
				/>
				<Card>
					<p className="an-type-body">
						<strong>{t("hooks:title")}</strong> {t("hooks:introDescriptionBody")}{" "}
						<code className="font-code">.antre/hooks/</code> {t("hooks:introDescriptionSuffix")}
					</p>
					<FlowSteps steps={[t("hooks:flowEvent"), t("hooks:flowHookScript"), t("hooks:flowResult")]} />
					<p className="an-type-small text-ink-muted">
						{t("hooks:introHookMdPrefix")} <code className="font-code">HOOK.md</code> {t("hooks:introHookMdMiddle")}{" "}
						<strong>{t("common:actions.save")}</strong> {t("hooks:introHookMdSuffix")}
					</p>
				</Card>
				{hooks.value.length > 0 ? (
					<List label={t("hooks:title")}>
						{hooks.value.map((hook) => (
							<HookRow key={hook.name} hook={hook} />
						))}
					</List>
				) : loading.value ? (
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
