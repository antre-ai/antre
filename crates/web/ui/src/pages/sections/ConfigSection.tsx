// ── Configuration + GraphQL sections ─────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Actions, Card } from "../../components/ui/Card";
import { Switch } from "../../components/ui/Checkbox";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { KeyValue } from "../../components/ui/KeyValue";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { PathText } from "../../components/ui/PathText";
import { Loading } from "../../components/ui/States";
import { TextAreaField } from "../../components/ui/Textarea";
import { confirmAction } from "../../confirm";
import { sendRpc } from "../../helpers";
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
		<SectionPage title={title} width="full">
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

export function ConfigSection(): VNode {
	const [toml, setToml] = useState("");
	const [configPath, setConfigPath] = useState("");
	const [configLoading, setConfigLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [testing, setTesting] = useState(false);
	const [resettingTemplate, setResettingTemplate] = useState(false);
	const [restarting, setRestarting] = useState(false);
	const [msg, setMsg] = useState<string | null>(null);
	const [err, setErr] = useState<string | null>(null);
	const [warnings, setWarnings] = useState<string[]>([]);

	function fetchConfig(): void {
		setConfigLoading(true);
		rerender();
		fetch("/api/config")
			.then((r) => {
				if (!r.ok) {
					return r.text().then((text) => {
						try {
							const json = JSON.parse(text);
							return { error: json.error || `HTTP ${r.status}: ${r.statusText}` };
						} catch (_e) {
							return { error: `HTTP ${r.status}: ${r.statusText}` };
						}
					});
				}
				return r.json().catch(() => ({ error: t("common:errors.invalidJsonServer") }));
			})
			.then((d: { error?: string; toml?: string; path?: string }) => {
				if (d.error) {
					setErr(d.error);
				} else {
					setToml(d.toml || "");
					setConfigPath(d.path || "");
					setErr(null);
				}
				setConfigLoading(false);
				rerender();
			})
			.catch((fetchErr: Error) => {
				let errMsg = fetchErr.message || t("common:errors.networkError");
				if (errMsg.includes("pattern")) {
					errMsg = t("common:errors.serverUnreachableHint");
				}
				setErr(errMsg);
				setConfigLoading(false);
				rerender();
			});
	}

	useEffect(() => {
		fetchConfig();
	}, []);

	function onTest(e: Event): void {
		e.preventDefault();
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

	function onRestart(): void {
		setRestarting(true);
		setMsg(null);
		setErr(null);
		rerender();

		void restartAndReload().then((error) => {
			if (!error) return;
			setRestarting(false);
			setErr(error);
			rerender();
		});
	}

	function onReset(): void {
		fetchConfig();
		setMsg(null);
		setErr(null);
		setWarnings([]);
	}

	async function onResetToTemplate(): Promise<void> {
		const answer = await confirmAction({
			title: t("settings:config.resetConfirm"),
			text: t("settings:config.resetConfirmText"),
			confirmLabel: t("settings:config.resetConfirmAction"),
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
					setToml(d.toml || "");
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
				<TextAreaField
					label={t("settings:config.fileLabel")}
					labelEnd={configPath ? <PathText path={configPath} className="font-code text-ink-muted" /> : undefined}
					mono
					wrap="off"
					rows={20}
					value={toml}
					onInput={(value) => {
						setToml(value);
						setMsg(null);
						setErr(null);
						setWarnings([]);
					}}
				/>

				{warnings.length > 0 ? (
					<Notice tone="warn" title={t("settings:config.warnings")}>
						<ul className="flex flex-col gap-1 list-disc pl-4">
							{warnings.map((warning) => (
								<li key={warning}>{warning}</li>
							))}
						</ul>
					</Notice>
				) : null}

				<div className="flex flex-wrap gap-2">
					<Actions>
						<Button onClick={onTest} busy={testing} disabled={running && !testing}>
							{testing ? t("settings:config.testingBtn") : t("settings:config.testBtn")}
						</Button>
						<Button onClick={onReset} disabled={running}>
							{t("settings:config.reloadBtn")}
						</Button>
						<Button
							onClick={() => void onResetToTemplate()}
							busy={resettingTemplate}
							disabled={running && !resettingTemplate}
						>
							{resettingTemplate ? t("settings:config.resetting") : t("settings:config.resetToDefaults")}
						</Button>
						<Button variant="danger" onClick={onRestart} busy={restarting} disabled={running && !restarting}>
							{restarting ? t("settings:config.restarting") : t("settings:config.restartBtn")}
						</Button>
					</Actions>
					<Button type="submit" variant="primary" className="ml-auto" busy={saving} disabled={running && !saving}>
						{saving ? t("settings:config.savingBtn") : t("settings:config.saveBtn")}
					</Button>
				</div>

				{/* Always there, for screen readers to announce what comes into it. */}
				<div aria-live="polite" className="empty:absolute">
					{restarting ? (
						<Notice tone="info" title={t("settings:config.restartingAntre")}>
							{t("settings:config.autoReloadHint")}
						</Notice>
					) : msg ? (
						<Notice tone="ok">{msg}</Notice>
					) : null}
				</div>
				{err ? (
					<Notice tone="error">
						<span className="whitespace-pre-wrap font-code">{err}</span>
					</Notice>
				) : null}
			</form>

			<Notice tone="neutral" title={t("settings:config.tipLabel")}>
				{t("settings:config.templateTip")}
			</Notice>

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
