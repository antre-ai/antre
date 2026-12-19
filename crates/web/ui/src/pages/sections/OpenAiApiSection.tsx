// ── OpenAI-compatible API section ───────────────────────────
//
// Turns the /v1 endpoints on, manages the scoped keys that call them and
// shows each key's usage. Backed by /api/openai-api/*.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions, Card } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { CopyField } from "../../components/ui/CopyButton";
import { Field, Fieldset } from "../../components/ui/Field";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { SaveButton, useSaveState } from "../../components/ui/SaveButton";
import { SecretShownOnce } from "../../components/ui/SecretShownOnce";
import { SelectField } from "../../components/ui/Select";
import { EmptyState, Loading } from "../../components/ui/States";
import { Table } from "../../components/ui/Table";
import { TextAreaField } from "../../components/ui/Textarea";
import { confirmAction } from "../../confirm";
import { formatNumber } from "../../format";
import { localizedApiErrorMessage } from "../../helpers";
import { t } from "../../i18n";
import { rerender } from "./_shared";
import { NotLoaded, Refused } from "./FailureNotice";
import { focusRow } from "./focus-row";
import { type Failure, toFailure } from "./refusal";
import { UtcTime } from "./UtcTime";

type AgentTools = "trusted" | "public" | "none";

interface OpenAiApiSettings {
	enabled: boolean;
	requests_per_minute: number;
	agent_timeout_secs: number;
	agent_tools: AgentTools;
	allowed_origins: string[];
}

interface UsageRow {
	model: string;
	requests: number;
	errors: number;
	input_tokens: number;
	output_tokens: number;
	last_day: string;
}

interface OpenAiKey {
	id: number;
	label: string;
	key_prefix: string;
	created_at: string;
	scopes: string[];
	usage: UsageRow[];
}

interface AgentOption {
	id: string;
	name: string;
}

interface KeysPayload {
	keys: OpenAiKey[];
	agents: AgentOption[];
	usage_days: number;
}

interface CreatedKey {
	id: number;
	key: string;
}

const PASSTHROUGH = "openai.passthrough";
const ALL_AGENTS = "openai.agents";
const AGENT_PREFIX = "openai.agent:";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, {
		...init,
		headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
	});
	const body = (await response.json().catch(() => ({}))) as T & { error?: string };
	if (!response.ok) throw new Error(localizedApiErrorMessage(body, `HTTP ${response.status}`));
	return body;
}

/** Human label of a stored scope. */
export function scopeLabel(scope: string, agents: AgentOption[]): string {
	if (scope === PASSTHROUGH) return t("settings:openaiApi.scopePassthrough");
	if (scope === ALL_AGENTS) return t("settings:openaiApi.scopeAllAgents");
	if (scope.startsWith(AGENT_PREFIX)) {
		const id = scope.slice(AGENT_PREFIX.length);
		const name = agents.find((agent) => agent.id === id)?.name ?? id;
		return t("settings:openaiApi.scopeAgent", { name });
	}
	return scope;
}

/** Scopes picked in the create form, in the order the server stores them. */
export function selectedScopes(passthrough: boolean, allAgents: boolean, agentIds: string[]): string[] {
	const scopes: string[] = [];
	if (passthrough) scopes.push(PASSTHROUGH);
	if (allAgents) scopes.push(ALL_AGENTS);
	else scopes.push(...agentIds.map((id) => `${AGENT_PREFIX}${id}`));
	return scopes;
}

function totals(usage: UsageRow[]): { requests: number; errors: number; tokens: number } {
	return usage.reduce(
		(acc, row) => ({
			requests: acc.requests + row.requests,
			errors: acc.errors + row.errors,
			tokens: acc.tokens + row.input_tokens + row.output_tokens,
		}),
		{ requests: 0, errors: 0, tokens: 0 },
	);
}

// ── Endpoint ────────────────────────────────────────────────

interface SettingsFormProps {
	settings: OpenAiApiSettings;
	onSaved: (settings: OpenAiApiSettings) => void;
}

interface Refusal {
	field: "origins" | "timeout" | null;
	text: string;
}

/** The server starts with the setting it refuses: "allowed_origins[0]: …". */
function readRefusal(message: string, origins: string[]): Refusal {
	const index = /^allowed_origins\[(\d+)\]/.exec(message)?.[1];
	if (index) {
		const origin = origins[Number(index)];
		const text =
			origin === "*" ? t("settings:openaiApi.originWildcard") : t("settings:openaiApi.originInvalid", { origin });
		return { field: "origins", text };
	}
	if (message.startsWith("agent_timeout_secs")) {
		return { field: "timeout", text: t("settings:openaiApi.agentTimeoutTooShort") };
	}
	return { field: null, text: message };
}

function SettingsForm({ settings, onSaved }: SettingsFormProps): VNode {
	const [enabled, setEnabled] = useState(settings.enabled);
	const [rpm, setRpm] = useState(String(settings.requests_per_minute));
	const [timeout, setTimeoutSecs] = useState(String(settings.agent_timeout_secs));
	const [tools, setTools] = useState<AgentTools>(settings.agent_tools);
	const [origins, setOrigins] = useState(settings.allowed_origins.join("\n"));
	const save = useSaveState(t("settings:openaiApi.title"));
	const [refusal, setRefusal] = useState<Refusal | null>(null);
	const baseUrl = `${window.location.origin}/v1`;

	function onSave(event: Event): void {
		event.preventDefault();
		save.reset();
		save.setSaving(true);
		setRefusal(null);
		const body = {
			enabled,
			requests_per_minute: Number.parseInt(rpm, 10) || 0,
			agent_timeout_secs: Number.parseInt(timeout, 10) || 0,
			agent_tools: tools,
			allowed_origins: origins
				.split("\n")
				.map((origin) => origin.trim())
				.filter(Boolean),
		};
		requestJson<OpenAiApiSettings>("/api/openai-api/settings", { method: "PUT", body: JSON.stringify(body) })
			.then((saved) => {
				onSaved(saved);
				save.flashSaved();
			})
			.catch((error: Error) => {
				const refused = readRefusal(error.message, body.allowed_origins);
				setRefusal(refused);
				save.setError(refused.text);
			})
			.finally(() => {
				save.setSaving(false);
				rerender();
			});
	}

	const errorOf = (field: Refusal["field"]): string | undefined =>
		refusal?.field === field ? refusal.text : undefined;

	return (
		<Section title={t("settings:openaiApi.endpointHeading")}>
			<form className="flex flex-col gap-4" onSubmit={onSave}>
				<Checkbox
					id="openai-api-enabled"
					label={t("settings:openaiApi.enable")}
					checked={enabled}
					onChange={setEnabled}
				/>
				<Field label={t("settings:openaiApi.baseUrl")}>
					<CopyField value={baseUrl} label={t("settings:openaiApi.baseUrl")} />
				</Field>
				<TextField
					id="openai-api-rpm"
					label={t("settings:openaiApi.requestsPerMinute")}
					hint={t("settings:openaiApi.requestsPerMinuteHelp")}
					type="number"
					min={0}
					value={rpm}
					onInput={setRpm}
				/>
				<TextField
					id="openai-api-timeout"
					label={t("settings:openaiApi.agentTimeout")}
					error={errorOf("timeout")}
					type="number"
					min={1}
					value={timeout}
					onInput={setTimeoutSecs}
				/>
				<SelectField
					id="openai-api-agent-tools"
					label={t("settings:openaiApi.agentTools")}
					hint={t("settings:openaiApi.agentToolsHelp")}
					value={tools}
					onChange={setTools}
					options={[
						{ value: "trusted", label: t("settings:openaiApi.agentToolsTrusted") },
						{ value: "public", label: t("settings:openaiApi.agentToolsPublic") },
						{ value: "none", label: t("settings:openaiApi.agentToolsNone") },
					]}
				/>
				<TextAreaField
					id="openai-api-origins"
					label={t("settings:openaiApi.allowedOrigins")}
					hint={t("settings:openaiApi.allowedOriginsHelp")}
					error={errorOf("origins")}
					placeholder="https://app.example.com"
					mono
					value={origins}
					onInput={setOrigins}
				/>
				<Actions>
					<SaveButton type="submit" saving={save.saving} saved={save.saved} />
					<FormMessage error={errorOf(null)} />
				</Actions>
			</form>
		</Section>
	);
}

// ── Key creation ────────────────────────────────────────────

interface CreateKeyFormProps {
	agents: AgentOption[];
	onCreated: (created: CreatedKey) => void;
}

function CreateKeyForm({ agents, onCreated }: CreateKeyFormProps): VNode {
	const [label, setLabel] = useState("");
	const [passthrough, setPassthrough] = useState(true);
	const [allAgents, setAllAgents] = useState(false);
	const [agentIds, setAgentIds] = useState<string[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const scopes = selectedScopes(passthrough, allAgents, agentIds);

	function toggleAgent(id: string, checked: boolean): void {
		setAgentIds((current) => (checked ? [...current, id] : current.filter((value) => value !== id)));
	}

	const missing = label.trim()
		? scopes.length > 0
			? undefined
			: t("settings:openaiApi.needsScope")
		: t("settings:openaiApi.needsName");

	function onCreate(event: Event): void {
		event.preventDefault();
		if (missing || busy) return;
		setBusy(true);
		setError(null);
		requestJson<CreatedKey>("/api/openai-api/keys", {
			method: "POST",
			body: JSON.stringify({ label: label.trim(), scopes }),
		})
			.then((created) => {
				setLabel("");
				onCreated(created);
			})
			.catch((e: Error) => setError(e.message))
			.finally(() => {
				setBusy(false);
				rerender();
			});
	}

	return (
		<form onSubmit={onCreate}>
			<Card
				title={t("settings:openaiApi.newKey")}
				footer={
					<>
						<FormMessage error={error} />
						<Button type="submit" variant="primary" busy={busy} disabledReason={missing}>
							{busy ? t("common:actions.saving") : t("settings:openaiApi.createKey")}
						</Button>
					</>
				}
			>
				<TextField
					id="openai-api-key-label"
					label={t("settings:openaiApi.keyLabel")}
					placeholder={t("settings:openaiApi.keyLabelPlaceholder")}
					value={label}
					onInput={setLabel}
				/>
				<Fieldset legend={t("settings:openaiApi.keyCanUse")}>
					<Checkbox
						id="openai-api-scope-passthrough"
						label={t("settings:openaiApi.scopePassthrough")}
						hint={t("settings:openaiApi.scopePassthroughHelp")}
						checked={passthrough}
						onChange={setPassthrough}
					/>
					<Checkbox
						id="openai-api-scope-all-agents"
						label={t("settings:openaiApi.scopeAllAgents")}
						checked={allAgents}
						onChange={setAllAgents}
					/>
					{allAgents
						? null
						: agents.map((agent) => (
								<Checkbox
									key={agent.id}
									id={`openai-api-scope-agent-${agent.id}`}
									className="pl-6"
									label={
										<>
											{t("settings:openaiApi.scopeAgent", { name: agent.name })}{" "}
											<span className="font-code text-caption text-ink-muted">agent:{agent.id}</span>
										</>
									}
									checked={agentIds.includes(agent.id)}
									onChange={(checked) => toggleAgent(agent.id, checked)}
								/>
							))}
				</Fieldset>
			</Card>
		</form>
	);
}

// ── Key list ────────────────────────────────────────────────

interface KeyRowProps {
	apiKey: OpenAiKey;
	agents: AgentOption[];
	usageDays: number;
	busy: boolean;
	failure: Failure | null;
	onRevoke: () => void;
}

function KeyRow({ apiKey, agents, usageDays, busy, failure, onRevoke }: KeyRowProps): VNode {
	const sum = totals(apiKey.usage);
	return (
		<ListRow
			id={`openai-key-${apiKey.id}`}
			title={apiKey.label}
			badges={apiKey.scopes.map((scope) => (
				<Badge key={scope} size="sm">
					{scopeLabel(scope, agents)}
				</Badge>
			))}
			meta={
				<>
					<span className="font-code">{apiKey.key_prefix}…</span>
					{" · "}
					<UtcTime value={apiKey.created_at} />
					{" · "}
					<span data-testid="openai-key-usage">
						{t("settings:openaiApi.usageSummary", {
							days: usageDays,
							requests: formatNumber(sum.requests),
							tokens: formatNumber(sum.tokens),
							errors: formatNumber(sum.errors),
						})}
					</span>
				</>
			}
			actions={
				<Button variant="danger" size="sm" busy={busy} onClick={onRevoke}>
					{t("settings:openaiApi.revoke")}
				</Button>
			}
		>
			{apiKey.usage.length > 0 || failure ? (
				<div className="flex flex-col gap-2">
					{failure ? <Refused failure={failure} /> : null}
					{apiKey.usage.length > 0 ? (
						<Table
							label={t("settings:openaiApi.usageTable", { name: apiKey.label })}
							stackOnPhone
							rows={apiKey.usage}
							rowKey={(row) => row.model}
							columns={[
								{
									id: "model",
									header: t("settings:openaiApi.usageModel"),
									cell: (row) => <span className="font-code">{row.model}</span>,
									wrap: true,
									card: "title",
								},
								{
									id: "requests",
									header: t("settings:openaiApi.usageRequests"),
									cell: (row) => formatNumber(row.requests),
									align: "end",
								},
								{
									id: "tokens",
									header: t("settings:openaiApi.usageTokens"),
									cell: (row) => formatNumber(row.input_tokens + row.output_tokens),
									align: "end",
								},
								{
									id: "errors",
									header: t("settings:openaiApi.usageErrors"),
									cell: (row) => formatNumber(row.errors),
									align: "end",
								},
							]}
						/>
					) : null}
				</div>
			) : null}
		</ListRow>
	);
}

function UsageExample({ baseUrl }: { baseUrl: string }): VNode {
	const curl = `curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer $ANTRE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "agent:main", "messages": [{"role": "user", "content": "Hello"}]}'`;
	return (
		<Section title={t("settings:openaiApi.exampleHeading")} hint={t("settings:openaiApi.exampleText")}>
			<CodeBlock label={t("settings:openaiApi.exampleLabel")} text={curl} />
		</Section>
	);
}

// ── Section ─────────────────────────────────────────────────

export function OpenAiApiSection(): VNode {
	const [settings, setSettings] = useState<OpenAiApiSettings | null>(null);
	const [keys, setKeys] = useState<KeysPayload | null>(null);
	const [created, setCreated] = useState<CreatedKey | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
	const [refused, setRefused] = useState<{ id: number; failure: Failure } | null>(null);
	const [revoking, setRevoking] = useState<number | null>(null);

	useEffect(() => {
		Promise.all([
			requestJson<OpenAiApiSettings>("/api/openai-api/settings"),
			requestJson<KeysPayload>("/api/openai-api/keys"),
		])
			.then(([loadedSettings, loadedKeys]) => {
				setSettings(loadedSettings);
				setKeys(loadedKeys);
			})
			.catch((e: Error) => setError(e.message))
			.finally(rerender);
	}, []);

	async function reloadKeys(): Promise<void> {
		try {
			setKeys(await requestJson<KeysPayload>("/api/openai-api/keys"));
			setLoadFailure(null);
		} catch (failure) {
			setLoadFailure(toFailure(t("settings:security.apiKeysLoadFailed"), failure));
		}
	}

	async function onRevoke(apiKey: OpenAiKey): Promise<void> {
		const answer = await confirmAction({
			title: t("settings:security.apiKeyRevokeConfirm", { name: apiKey.label }),
			text: t("settings:security.apiKeyRevokeConfirmText"),
			confirmLabel: t("settings:security.apiKeyRevokeAction"),
			tone: "danger",
		});
		if (!answer) return;
		setRefused(null);
		setRevoking(apiKey.id);
		try {
			await requestJson<{ ok: boolean }>(`/api/openai-api/keys/${apiKey.id}`, { method: "DELETE" });
		} catch (failure) {
			const title = t("settings:security.apiKeyRevokeFailed", { name: apiKey.label });
			setRefused({ id: apiKey.id, failure: toFailure(title, failure) });
			return;
		} finally {
			setRevoking(null);
		}
		setCreated((shown) => (shown?.id === apiKey.id ? null : shown));
		await focusRow(document.getElementById(`openai-key-${apiKey.id}`), () => {
			setKeys((current) => current && { ...current, keys: current.keys.filter((other) => other.id !== apiKey.id) });
			return reloadKeys();
		});
	}

	const title = t("settings:openaiApi.title");
	if (!(settings && keys)) {
		return (
			<Page scrolls title={title} width="narrow">
				{error ? <Notice tone="error">{error}</Notice> : <Loading />}
			</Page>
		);
	}

	return (
		<Page scrolls title={title} subtitle={t("settings:openaiApi.intro")} width="narrow">
			<SettingsForm settings={settings} onSaved={setSettings} />
			<Section title={t("settings:openaiApi.keysHeading")} hint={t("settings:openaiApi.keysIntro")}>
				{keys.keys.length > 0 ? (
					<List label={t("settings:openaiApi.keysHeading")}>
						{keys.keys.map((apiKey) => (
							<KeyRow
								key={apiKey.id}
								apiKey={apiKey}
								agents={keys.agents}
								usageDays={keys.usage_days}
								busy={revoking === apiKey.id}
								failure={refused?.id === apiKey.id ? refused.failure : null}
								onRevoke={() => void onRevoke(apiKey)}
							/>
						))}
					</List>
				) : loadFailure ? null : (
					<EmptyState compact title={t("settings:openaiApi.noKeys")} />
				)}
				<NotLoaded failure={loadFailure} onRetry={() => void reloadKeys()} />
				{created ? (
					<SecretShownOnce
						title={t("settings:openaiApi.copyWarning")}
						label={t("settings:openaiApi.newKey")}
						secret={created.key}
						onClose={() => setCreated(null)}
						data-testid="openai-new-key"
					/>
				) : null}
				<CreateKeyForm
					agents={keys.agents}
					onCreated={(key) => {
						setCreated(key);
						void reloadKeys();
					}}
				/>
			</Section>
			<UsageExample baseUrl={`${window.location.origin}/v1`} />
		</Page>
	);
}
