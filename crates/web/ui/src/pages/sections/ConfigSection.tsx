// ── Configuration + GraphQL sections ─────────────────────────

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Switch } from "../../components/ui/Checkbox";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { KeyValue } from "../../components/ui/KeyValue";
import { MenuButton, type MenuSpec } from "../../components/ui/Menu";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { PathText } from "../../components/ui/PathText";
import { Loading } from "../../components/ui/States";
import { TextAreaField } from "../../components/ui/Textarea";
import { confirmAction } from "../../confirm";
import { localizedApiErrorMessage, sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { restartAndReload } from "../../restart";
import { clearAllSessions } from "../../sessions";
import { connected } from "../../signals";
import { showToast } from "../../ui";
import type { RpcResponse } from "./_shared";
import { rerender } from "./_shared";
import { SectionPage } from "./SectionPage";

interface ConfigSaveResponse {
	ok?: boolean;
	error?: string;
	restart_required?: boolean;
	restart_paths?: string[];
	applied_paths?: string[];
}

export function configSavedMessage(d: ConfigSaveResponse): string {
	const restart = d.restart_paths ?? [];
	if (d.restart_required && restart.length > 0) {
		return t("settings:config.savedRestartFor", { paths: restart.join(", ") });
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
				} else {
					setErr((res?.error as { message?: string })?.message || t("common:errors.graphqlLoadFailed"));
				}
				setLoadingConfig(false);
				rerender();
			})
			.catch((error: Error) => {
				setErr(error?.message || t("common:errors.graphqlLoadFailed"));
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
					setErr((res?.error as { message?: string })?.message || t("common:errors.graphqlUpdateFailed"));
				}
				rerender();
			})
			.catch((error: Error) => {
				setSaving(false);
				setErr(error?.message || t("common:errors.graphqlUpdateFailed"));
				rerender();
			});
	}

	const title = t("settings:nav.items.graphql");
	if (!connected.value || loadingConfig) {
		return (
			<SectionPage title={title} width="full">
				<Loading label={connected.value ? undefined : t("common:status.connecting")} />
			</SectionPage>
		);
	}

	return (
		<SectionPage title={title} subtitle={t("settings:config.graphqlIntro")} width="full">
			<Card>
				<Switch
					id="graphqlEnabledToggle"
					label={t("settings:config.graphqlServer")}
					hint={saving ? t("onboarding:remote.applying") : undefined}
					checked={enabled}
					busy={saving}
					onChange={onToggle}
				/>
				{enabled ? (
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

			{enabled ? (
				<div className="flex flex-1 min-h-96 overflow-hidden rounded-corner-m border border-line bg-raised">
					<iframe
						src="/graphql"
						className="flex-1 border-0"
						title={t("settings:config.graphiql")}
						allow="clipboard-write"
					/>
				</div>
			) : null}
		</SectionPage>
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
		fetch("/api/config")
			.then((r) => {
				if (!r.ok) {
					return r.text().then((text) => {
						try {
							return { error: localizedApiErrorMessage(JSON.parse(text), `HTTP ${r.status}: ${r.statusText}`) };
						} catch (_e) {
							return { error: `HTTP ${r.status}: ${r.statusText}` };
						}
					});
				}
				return r.json().catch(() => ({ error: t("common:errors.invalidJsonServer") }));
			})
			.then((d: { error?: string; toml?: string; path?: string }) => {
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
					setLoadError(null);
				}
				setConfigLoading(false);
				rerender();
			})
			.catch((fetchErr: Error) => {
				let errMsg = fetchErr.message || t("common:errors.networkError");
				if (errMsg.includes("pattern")) {
					errMsg = t("common:errors.serverUnreachableHint");
				}
				showUnread(errMsg);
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
		setWarnings([]);
	}

	function onTest(): void {
		setTesting(true);
		setMsg(null);
		setErr(null);
		setWarnings([]);
		rerender();

		fetch("/api/config/validate", {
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
					setErr(d.error || t("common:errors.invalidConfig"));
				}
				rerender();
			})
			.catch((fetchErr: Error) => {
				setTesting(false);
				let errMsg = fetchErr.message || t("common:errors.networkError");
				if (errMsg.includes("pattern")) {
					errMsg = t("common:errors.serverUnreachable");
				}
				setErr(errMsg);
				rerender();
			});
	}

	function onSave(e: Event): void {
		e.preventDefault();
		setSaving(true);
		setMsg(null);
		setErr(null);
		setWarnings([]);
		setRestartNeeded(false);
		rerender();

		fetch("/api/config", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ toml }),
		})
			.then((r) => r.json().catch(() => ({ error: t("common:errors.invalidJson") })))
			.then((d: ConfigSaveResponse) => {
				setSaving(false);
				if (d.ok) {
					draft = null;
					setSaved(toml);
					setChangedSince(false);
					setLoadError(null);
					setRestartNeeded(d.restart_required === true);
					setMsg(configSavedMessage(d));
				} else {
					setErr(d.error || t("common:errors.saveFailed"));
				}
				rerender();
			})
			.catch((fetchErr: Error) => {
				setSaving(false);
				let errMsg = fetchErr.message || t("common:errors.networkError");
				if (errMsg.includes("pattern")) {
					errMsg = t("common:errors.serverUnreachable");
				}
				setErr(errMsg);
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

		fetch("/api/config/template")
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
				let errMsg = fetchErr.message || t("common:errors.networkError");
				if (errMsg.includes("pattern")) {
					errMsg = t("common:errors.serverUnreachable");
				}
				setErr(errMsg);
				rerender();
			});
	}

	const title = t("settings:config.title");
	if (configLoading) {
		return (
			<SectionPage title={title}>
				<Loading />
			</SectionPage>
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
		<SectionPage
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
					<Notice
						tone="error"
						title={t("settings:config.notRead")}
						actions={
							<Button size="sm" disabled={running} onClick={() => fetchConfig()}>
								{t("common:actions.retry")}
							</Button>
						}
					>
						{loadError}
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
		</SectionPage>
	);
}

function DeleteAllSessionsCard(): VNode {
	const [deleting, setDeleting] = useState(false);

	function onDelete(): void {
		if (deleting) return;
		setDeleting(true);
		rerender();
		clearAllSessions()
			.then((res) => {
				if (res?.ok && !res?.skipped) {
					showToast(t("settings:config.sessionsDeleted"), "success");
				}
			})
			.finally(() => {
				setDeleting(false);
				rerender();
			});
	}

	return (
		<Card
			tone="danger"
			title={t("settings:security.dangerZone")}
			footer={
				<Button variant="danger" icon="trash" onClick={onDelete} busy={deleting}>
					{deleting ? t("skills:deleting") : t("settings:config.deleteSessions")}
				</Button>
			}
		>
			<p className="text-body">{t("settings:config.deleteSessionsHint")}</p>
		</Card>
	);
}
