// ── Configuration + GraphQL sections ─────────────────────────

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Switch } from "../../components/ui/Checkbox";
import { CopyField } from "../../components/ui/CopyButton";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { RetryNotice } from "../../components/ui/Failures";
import { Field } from "../../components/ui/Field";
import { KeyValue } from "../../components/ui/KeyValue";
import { MenuButton, type MenuSpec } from "../../components/ui/Menu";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { PathText } from "../../components/ui/PathText";
import { Loading } from "../../components/ui/States";
import { TextAreaField } from "../../components/ui/Textarea";
import { confirmAction } from "../../confirm";
import { formatList } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { useFailure } from "../../outcomes";
import { answerReason, fetchAnswer, fetchOrThrow, reasonOf, withReason } from "../../refusal";
import { restartAndReload } from "../../restart";
import { clearAllSessions } from "../../sessions";
import { connected } from "../../signals";
import { showToast } from "../../ui";
import { isMobileViewport, type RpcResponse, rerender } from "./_shared";

interface ConfigSaveResponse {
	ok?: boolean;
	error?: string;
	code?: string;
	/** Set by the server when the save was refused because the stored config changed. */
	conflict?: boolean;
	/** The content version after a successful save (echoed on the next save). */
	version?: string;
	restart_required?: boolean;
	restart_paths?: string[];
	applied_paths?: string[];
}

function configSavedMessage(d: ConfigSaveResponse): string {
	const restart = d.restart_paths ?? [];
	if (d.restart_required && restart.length > 0) {
		return t("settings:config.savedRestartFor", { paths: formatList(restart) });
	}
	if (d.restart_required) {
		return t("settings:config.configSaved");
	}
	if ((d.applied_paths ?? []).length > 0) {
		return t("settings:config.savedApplied");
	}
	return t("settings:config.savedNoChange");
}

export function GraphqlSection(): VNode {
	const [loadingConfig, setLoadingConfig] = useState(true);
	const [enabled, setEnabled] = useState(false);
	const [saving, setSaving] = useState(false);
	const [warning, setWarning] = useState<string | null>(null);
	const [err, setErr] = useState<string | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const origin = window.location.origin;
	const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
	const httpEndpoint = `${origin}/graphql`;
	const wsEndpoint = `${wsProtocol}//${window.location.host}/graphql`;

	function loadGraphqlConfig(): void {
		if (!connected.value) {
			setLoadingConfig(true);
			return;
		}
		setLoadingConfig(true);
		sendRpc("graphql.config.get", {})
			.then((res: RpcResponse) => {
				if (res?.ok) {
					setEnabled((res.payload as { enabled?: boolean })?.enabled !== false);
					setErr(null);
					setLoadError(null);
				} else {
					setLoadError(reasonOf(res?.error));
				}
				setLoadingConfig(false);
				rerender();
			})
			.catch((error: Error) => {
				setLoadError(reasonOf(error));
				setLoadingConfig(false);
				rerender();
			});
	}

	useEffect(() => {
		if (connected.value) {
			loadGraphqlConfig();
		} else {
			setLoadingConfig(true);
			setSaving(false);
			setWarning(null);
		}
	}, [connected.value]);

	function onToggle(nextEnabled: boolean): void {
		if (!connected.value) {
			setErr(t("common:errors.serverUnreachable"));
			rerender();
			return;
		}
		setSaving(true);
		setWarning(null);
		setErr(null);
		rerender();

		sendRpc("graphql.config.set", { enabled: nextEnabled })
			.then((res: RpcResponse) => {
				setSaving(false);
				if (res?.ok) {
					const payload = res.payload as { enabled?: boolean; persisted?: boolean };
					setEnabled(payload?.enabled !== false);
					if (payload?.persisted === false) {
						setWarning(t("settings:config.graphqlNotPersisted"));
					}
				} else {
					setErr(withReason(t("common:errors.graphqlUpdateFailed"), res?.error));
				}
				rerender();
			})
			.catch((error: Error) => {
				setSaving(false);
				setErr(withReason(t("common:errors.graphqlUpdateFailed"), error));
				rerender();
			});
	}

	const title = t("settings:nav.items.graphql");
	// The explorer has no room there for its editor and its result.
	const phone = isMobileViewport();
	// Before anything else: a switch that shows "off" for a state that nobody knows would be wrong.
	if (connected.value && loadError) {
		return (
			<Page scrolls title={title} width="full">
				<RetryNotice title={t("common:errors.graphqlLoadFailed")} retrying={loadingConfig} onRetry={loadGraphqlConfig}>
					{loadError}
				</RetryNotice>
			</Page>
		);
	}
	if (!connected.value || loadingConfig) {
		return (
			<Page scrolls title={title} width="full">
				<Loading label={connected.value ? undefined : t("common:status.connecting")} />
			</Page>
		);
	}

	return (
		<Page scrolls title={title} subtitle={t("settings:config.graphqlIntro")} width="full">
			<Card>
				<Switch
					id="graphqlEnabledToggle"
					label={t("settings:config.graphqlServer")}
					hint={saving ? t("onboarding:remote.applying") : undefined}
					checked={enabled}
					busy={saving}
					onChange={onToggle}
				/>
				{enabled && phone ? (
					<>
						<Field label={t("settings:config.httpEndpoint")}>
							<CopyField label={t("settings:config.httpEndpoint")} value={httpEndpoint} />
						</Field>
						<Field label={t("settings:config.wsEndpoint")}>
							<CopyField label={t("settings:config.wsEndpoint")} value={wsEndpoint} />
						</Field>
						<ButtonLink variant="primary" href="/graphql" external>
							{t("settings:config.openGraphiql")}
						</ButtonLink>
					</>
				) : enabled ? (
					<KeyValue
						items={[
							{ label: t("settings:config.httpEndpoint"), value: httpEndpoint, mono: true, copy: httpEndpoint },
							{ label: t("settings:config.wsEndpoint"), value: wsEndpoint, mono: true, copy: wsEndpoint },
						]}
					/>
				) : null}
				{warning ? <Notice tone="warn">{warning}</Notice> : null}
				{err ? <FormMessage error={err} /> : null}
			</Card>

			{enabled && !phone ? (
				<div className="flex flex-1 min-h-96 overflow-hidden rounded-corner-m border border-line bg-raised">
					<iframe
						src="/graphql"
						className="flex-1 border-0"
						title={t("settings:config.graphiql")}
						allow="clipboard-write"
					/>
				</div>
			) : null}
		</Page>
	);
}

interface Draft {
	toml: string;
	/** The file as it was when the typing started. */
	base: string;
}

/** What is typed and not saved. It outlives the page, so that a look at another section loses nothing. */
let draft: Draft | null = null;

export function ConfigSection(): VNode {
	const [toml, setToml] = useState("");
	const [saved, setSaved] = useState("");
	/** False until there is a text to edit: saving an empty editor would erase a file that was not read. */
	const [hasText, setHasText] = useState(false);
	const [changedSince, setChangedSince] = useState(false);
	/** The version the editor's text was loaded from, echoed on save for optimistic concurrency. */
	const [baseVersion, setBaseVersion] = useState<string | null>(null);
	/** The server refused the last save because the stored config moved on; reload before retrying. */
	const [conflict, setConflict] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [configPath, setConfigPath] = useState("");
	const [configLoading, setConfigLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [testing, setTesting] = useState(false);
	const [resettingTemplate, setResettingTemplate] = useState(false);
	const [restarting, setRestarting] = useState(false);
	const [msg, setMsg] = useState<string | null>(null);
	const [err, setErr] = useState<string | null>(null);
	const [warnings, setWarnings] = useState<string[]>([]);
	const [restartNeeded, setRestartNeeded] = useState(false);
	const unsaved = toml !== saved;

	/** The draft stays there when the file cannot be read, so that nothing typed is lost with the server. */
	function showUnread(reason: string): void {
		setLoadError(reason);
		if (!draft) return;
		setToml(draft.toml);
		setSaved(draft.base);
		setHasText(true);
	}

	function fetchConfig({ dropDraft = false } = {}): void {
		setConfigLoading(true);
		rerender();
		fetchOrThrow("/api/config")
			.then((r) => r.json().catch(() => ({ error: t("common:errors.invalidJson") })))
			.then((d: { error?: string; toml?: string; path?: string; version?: string }) => {
				if (d.error) {
					showUnread(d.error);
				} else {
					if (dropDraft) draft = null;
					const file = d.toml || "";
					setSaved(file);
					setToml(draft?.toml ?? file);
					setHasText(true);
					setChangedSince(draft !== null && draft.base !== file);
					setConfigPath(d.path || "");
					setBaseVersion(d.version ?? null);
					setConflict(false);
					setLoadError(null);
				}
				setConfigLoading(false);
				rerender();
			})
			.catch((fetchErr: Error) => {
				showUnread(reasonOf(fetchErr));
				setConfigLoading(false);
				rerender();
			});
	}

	useEffect(() => {
		fetchConfig();
	}, []);

	useEffect(() => {
		if (!unsaved || restarting) return;
		const askBeforeLeaving = (event: BeforeUnloadEvent): void => event.preventDefault();
		window.addEventListener("beforeunload", askBeforeLeaving);
		return () => window.removeEventListener("beforeunload", askBeforeLeaving);
	}, [unsaved, restarting]);

	function edit(value: string): void {
		draft = value === saved ? null : { toml: value, base: draft?.base ?? saved };
		setToml(value);
		setHasText(true);
		setMsg(null);
		setErr(null);
		setConflict(false);
		setWarnings([]);
	}

	function onTest(): void {
		setTesting(true);
		setMsg(null);
		setErr(null);
		setWarnings([]);
		rerender();

		fetchAnswer("/api/config/validate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ toml }),
		})
			.then((r) => r.json().catch(() => ({ error: t("common:errors.invalidJson") })))
			.then((d: { valid?: boolean; error?: string; warnings?: string[] }) => {
				setTesting(false);
				if (d.valid) {
					setMsg(t("settings:config.valid"));
					setWarnings(d.warnings || []);
				} else {
					setErr(answerReason(d, t("common:errors.invalidConfig")));
				}
				rerender();
			})
			.catch((fetchErr: Error) => {
				setTesting(false);
				setErr(reasonOf(fetchErr));
				rerender();
			});
	}

	function onSave(e: Event): void {
		e.preventDefault();
		setSaving(true);
		setMsg(null);
		setErr(null);
		setConflict(false);
		setWarnings([]);
		setRestartNeeded(false);
		rerender();

		fetchAnswer("/api/config", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(baseVersion ? { toml, base_version: baseVersion } : { toml }),
		})
			.then((r) => r.json().catch(() => ({ error: t("common:errors.invalidJson") })))
			.then((d: ConfigSaveResponse) => {
				setSaving(false);
				if (d.ok) {
					draft = null;
					setSaved(toml);
					setChangedSince(false);
					setBaseVersion(d.version ?? null);
					setLoadError(null);
					setRestartNeeded(d.restart_required === true);
					setMsg(configSavedMessage(d));
				} else if (d.conflict) {
					// Keep the editor text intact: the user reloads, then redoes the change.
					setConflict(true);
				} else {
					setErr(answerReason(d, t("common:errors.saveFailed")));
				}
				rerender();
			})
			.catch((fetchErr: Error) => {
				setSaving(false);
				setErr(reasonOf(fetchErr));
				rerender();
			});
	}

	/** What a question adds when its answer loses what is typed. */
	function withLoss(text: string | null): ComponentChildren {
		return (
			<div className="flex flex-col gap-2">
				{text ? <p>{text}</p> : null}
				{unsaved ? <p>{t("settings:config.unsavedLost")}</p> : null}
			</div>
		);
	}

	async function onRestart(): Promise<void> {
		const answer = await confirmAction({
			title: t("settings:config.restartConfirm"),
			text: withLoss(t("settings:config.restartConfirmText")),
			confirmLabel: t("settings:vault.restart"),
			tone: "danger",
		});
		if (!answer) return;
		setRestarting(true);
		setMsg(null);
		setErr(null);
		rerender();
		const error = await restartAndReload();
		if (!error) return;
		setRestarting(false);
		setErr(error);
		rerender();
	}

	async function onReload(): Promise<void> {
		if (unsaved) {
			const answer = await confirmAction({
				title: t("settings:config.reloadConfirm"),
				text: withLoss(null),
				confirmLabel: t("settings:config.reloadBtn"),
				tone: "danger",
			});
			if (!answer) return;
		}
		setMsg(null);
		setErr(null);
		setWarnings([]);
		fetchConfig({ dropDraft: true });
	}

	async function onLoadTemplate(): Promise<void> {
		const answer = await confirmAction({
			title: t("settings:config.templateConfirm"),
			text: withLoss(t("settings:config.templateConfirmText")),
			confirmLabel: t("settings:config.templateConfirmAction"),
			tone: unsaved ? "danger" : "primary",
		});
		if (!answer) return;
		setResettingTemplate(true);
		setMsg(null);
		setErr(null);
		setWarnings([]);
		rerender();

		fetchAnswer("/api/config/template")
			.then((r) => {
				if (!r.ok) {
					return { error: t("settings:config.templateFailed", { status: r.status }) };
				}
				return r.json().catch(() => ({ error: t("common:errors.invalidJson") }));
			})
			.then((d: { error?: string; toml?: string }) => {
				setResettingTemplate(false);
				if (d.error) {
					setErr(d.error);
				} else {
					edit(d.toml || "");
					setMsg(t("settings:config.templateLoaded"));
				}
				rerender();
			})
			.catch((fetchErr: Error) => {
				setResettingTemplate(false);
				setErr(reasonOf(fetchErr));
				rerender();
			});
	}

	const title = t("settings:config.title");
	if (configLoading) {
		return (
			<Page scrolls title={title}>
				<Loading />
			</Page>
		);
	}

	const running = saving || testing || resettingTemplate || restarting;
	const moreActions = t("settings:config.moreActions");
	const getMenu = (): MenuSpec => ({
		label: moreActions,
		items: [
			{
				id: "reload",
				icon: "refresh",
				label: t("settings:config.reloadBtn"),
				onSelect: () => void onReload(),
			},
			{
				id: "template",
				icon: "book",
				label: t("settings:config.loadTemplate"),
				description: t("settings:config.loadTemplateHint"),
				onSelect: () => void onLoadTemplate(),
			},
			{
				id: "restart",
				icon: "server",
				label: t("settings:vault.restart"),
				danger: true,
				separatorBefore: true,
				onSelect: () => void onRestart(),
			},
		],
	});

	return (
		<Page
			scrolls
			title={title}
			subtitle={
				<>
					{t("settings:config.descriptionShort")}{" "}
					<ExternalLink href="https://antre-ai.github.io/docs/configuration">
						{t("settings:config.viewDocs")}
					</ExternalLink>
				</>
			}
		>
			<form className="flex flex-col gap-4" onSubmit={onSave}>
				{hasText ? (
					<TextAreaField
						label={<span className="whitespace-nowrap">{t("settings:config.fileLabel")}</span>}
						labelEnd={configPath ? <PathText path={configPath} className="font-code text-ink-muted" /> : undefined}
						mono
						wrap="off"
						rows={20}
						value={toml}
						readOnly={saving || restarting}
						onInput={edit}
					/>
				) : null}

				{loadError ? (
					<RetryNotice title={t("settings:config.notRead")} disabled={running} onRetry={() => fetchConfig()}>
						{loadError}
					</RetryNotice>
				) : null}

				{conflict ? (
					<Notice
						tone="error"
						title={t("settings:config.conflict")}
						actions={
							<Button size="sm" disabled={running} onClick={() => void onReload()}>
								{t("settings:config.reloadBtn")}
							</Button>
						}
					>
						{t("settings:config.conflictText")}
					</Notice>
				) : null}

				{changedSince ? (
					<Notice
						tone="warn"
						title={t("settings:config.changedSince")}
						actions={
							<Button size="sm" disabled={running} onClick={() => void onReload()}>
								{t("settings:config.reloadBtn")}
							</Button>
						}
					>
						{t("settings:config.changedSinceText")}
					</Notice>
				) : null}

				{warnings.length > 0 ? (
					<Notice tone="warn" title={t("settings:config.warnings")}>
						<ul className="flex flex-col gap-1 list-disc pl-4">
							{warnings.map((warning) => (
								<li key={warning}>{warning}</li>
							))}
						</ul>
					</Notice>
				) : null}

				<div className="flex items-center gap-2">
					<MenuButton size="md" label={moreActions} getMenu={getMenu} disabled={running} />
					<span className="flex-1 min-w-0 text-right text-caption text-ink-muted" aria-live="polite">
						{unsaved ? t("settings:config.unsaved") : null}
					</span>
					{hasText ? (
						<>
							<Button onClick={onTest} busy={testing} disabled={running && !testing}>
								{testing ? t("settings:config.testingBtn") : t("settings:config.testBtn")}
							</Button>
							<Button type="submit" variant="primary" busy={saving} disabled={running && !saving}>
								{saving ? t("settings:config.savingBtn") : t("settings:config.saveBtn")}
							</Button>
						</>
					) : null}
				</div>

				{/* Always there, for screen readers to announce what comes into it. */}
				<div aria-live="polite" className="empty:absolute">
					{restarting ? (
						<Notice tone="info" title={t("settings:config.restartingAntre")}>
							{t("settings:config.autoReloadHint")}
						</Notice>
					) : msg ? (
						<Notice
							tone="ok"
							actions={
								restartNeeded ? (
									<Button size="sm" onClick={() => void onRestart()}>
										{t("settings:vault.restart")}
									</Button>
								) : undefined
							}
						>
							{msg}
						</Notice>
					) : null}
				</div>
				{err ? (
					<Notice tone="error">
						<span className="whitespace-pre-wrap font-code">{err}</span>
					</Notice>
				) : null}
			</form>

			<DeleteAllSessionsCard />
		</Page>
	);
}

function DeleteAllSessionsCard(): VNode {
	const [deleting, setDeleting] = useState(false);
	const [failure, setFailure] = useFailure();

	async function onDelete(): Promise<void> {
		setDeleting(true);
		setFailure(null);
		const cleared = await clearAllSessions();
		setDeleting(false);
		if (!cleared) return;
		const { deleted, left, refused } = cleared;
		if (refused) setFailure(withReason(t("settings:config.sessionsNotDeleted"), refused));
		else if (left) setFailure(t("settings:config.sessionsLeft", { count: left }));
		if (deleted) showToast(t("settings:config.sessionsDeleted", { count: deleted }), "success");
		else if (!(refused || left)) showToast(t("settings:config.noSessionToDelete"), "info");
	}

	return (
		<Card
			tone="danger"
			title={t("settings:security.dangerZone")}
			footer={
				<>
					<FormMessage error={failure} />
					<Button variant="danger" icon="trash" onClick={onDelete} busy={deleting}>
						{deleting ? t("skills:deleting") : t("settings:config.deleteSessions")}
					</Button>
				</>
			}
		>
			<p className="text-body">{t("settings:config.deleteSessionsHint")}</p>
		</Card>
	);
}
