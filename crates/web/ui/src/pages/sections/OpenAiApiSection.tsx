// ── OpenAI-compatible API section ───────────────────────────
//
// Turns the /v1 endpoints on, manages the scoped keys that call them and
// shows each key's usage. Backed by /api/openai-api/*.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import {
	Badge,
	CheckboxField,
	CodeDisplay,
	CopyButton,
	EmptyState,
	ListItem,
	Loading,
	SaveButton,
	SectionHeading,
	SelectField,
	StatusMessage,
	SubHeading,
	TextAreaField,
	TextField,
	useSaveState,
} from "../../components/forms";
import { t } from "../../i18n";
import { rerender } from "./_shared";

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
	if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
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

// ── Settings card ───────────────────────────────────────────

interface SettingsCardProps {
	settings: OpenAiApiSettings;
	onSaved: (settings: OpenAiApiSettings) => void;
}

function SettingsForm({ settings, onSaved }: SettingsCardProps): VNode {
	const [enabled, setEnabled] = useState(settings.enabled);
	const [rpm, setRpm] = useState(String(settings.requests_per_minute));
	const [timeout, setTimeoutSecs] = useState(String(settings.agent_timeout_secs));
	const [tools, setTools] = useState<AgentTools>(settings.agent_tools);
	const [origins, setOrigins] = useState(settings.allowed_origins.join("\n"));
	const save = useSaveState();
	const baseUrl = `${window.location.origin}/v1`;

	function onSave(): void {
		save.setSaving(true);
		save.setError(null);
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
			.catch((error: Error) => save.setError(error.message))
			.finally(() => {
				save.setSaving(false);
				rerender();
			});
	}

	return (
		<div className="rounded border border-[var(--border)] p-3 flex flex-col gap-2 max-w-form">
			<SubHeading title={t("settings:openaiApi.endpointHeading")} />
			<CheckboxField
				id="openai-api-enabled"
				label={t("settings:openaiApi.enable")}
				checked={enabled}
				onChange={setEnabled}
			/>
			<div className="flex items-center gap-2 flex-wrap">
				<span className="text-xs text-[var(--muted)]">{t("settings:openaiApi.baseUrl")}</span>
				<CodeDisplay className="font-mono text-xs px-1.5 py-0.5 bg-[var(--bg)] rounded">{baseUrl}</CodeDisplay>
				<CopyButton text={baseUrl} small={true} />
			</div>
			<TextField
				id="openai-api-rpm"
				label={t("settings:openaiApi.requestsPerMinute")}
				type="number"
				value={rpm}
				onInput={setRpm}
				help={t("settings:openaiApi.requestsPerMinuteHelp")}
			/>
			<TextField
				id="openai-api-timeout"
				label={t("settings:openaiApi.agentTimeout")}
				type="number"
				value={timeout}
				onInput={setTimeoutSecs}
			/>
			<SelectField
				id="openai-api-agent-tools"
				label={t("settings:openaiApi.agentTools")}
				value={tools}
				onChange={(value) => setTools(value as AgentTools)}
				options={[
					{ value: "trusted", label: t("settings:openaiApi.agentToolsTrusted") },
					{ value: "public", label: t("settings:openaiApi.agentToolsPublic") },
					{ value: "none", label: t("settings:openaiApi.agentToolsNone") },
				]}
				help={t("settings:openaiApi.agentToolsHelp")}
			/>
			<TextAreaField
				id="openai-api-origins"
				label={t("settings:openaiApi.allowedOrigins")}
				value={origins}
				onInput={setOrigins}
				placeholder="https://app.example.com"
				help={t("settings:openaiApi.allowedOriginsHelp")}
				monospace={true}
			/>
			<div className="flex items-center gap-2">
				<SaveButton saving={save.saving} saved={save.saved} onClick={onSave} />
			</div>
			<StatusMessage error={save.error} />
		</div>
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

	function onCreate(): void {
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
		<div className="rounded border border-[var(--border)] p-3 flex flex-col gap-1">
			<SubHeading title={t("settings:openaiApi.newKey")} />
			<TextField
				id="openai-api-key-label"
				label={t("settings:openaiApi.keyLabel")}
				value={label}
				onInput={setLabel}
				placeholder={t("settings:openaiApi.keyLabelPlaceholder")}
			/>
			<div className="text-xs text-[var(--muted)] mb-1">{t("settings:openaiApi.keyCanUse")}</div>
			<CheckboxField
				id="openai-api-scope-passthrough"
				label={t("settings:openaiApi.scopePassthrough")}
				help={t("settings:openaiApi.scopePassthroughHelp")}
				checked={passthrough}
				onChange={setPassthrough}
			/>
			<CheckboxField
				id="openai-api-scope-all-agents"
				label={t("settings:openaiApi.scopeAllAgents")}
				checked={allAgents}
				onChange={setAllAgents}
			/>
			{allAgents ? null : (
				<div className="pl-5 flex flex-col">
					{agents.map((agent) => (
						<CheckboxField
							key={agent.id}
							id={`openai-api-scope-agent-${agent.id}`}
							label={t("settings:openaiApi.scopeAgent", { name: agent.name })}
							help={`agent:${agent.id}`}
							checked={agentIds.includes(agent.id)}
							onChange={(checked) => toggleAgent(agent.id, checked)}
						/>
					))}
				</div>
			)}
			<div className="flex items-center gap-2 mt-1">
				<button
					type="button"
					className="provider-btn"
					disabled={busy || !label.trim() || scopes.length === 0}
					onClick={onCreate}
				>
					{t("settings:openaiApi.createKey")}
				</button>
			</div>
			<StatusMessage error={error} />
		</div>
	);
}

// ── Key list ────────────────────────────────────────────────

interface KeyRowProps {
	apiKey: OpenAiKey;
	agents: AgentOption[];
	usageDays: number;
	onRevoke: (id: number) => void;
}

function KeyRow({ apiKey, agents, usageDays, onRevoke }: KeyRowProps): VNode {
	const sum = totals(apiKey.usage);
	return (
		<ListItem
			name={<span>{apiKey.label}</span>}
			badges={apiKey.scopes.map((scope) => (
				<Badge key={scope} label={scopeLabel(scope, agents)} variant="configured" />
			))}
			meta={
				<span className="flex gap-3 flex-wrap">
					<span className="font-mono">{apiKey.key_prefix}…</span>
					<time dateTime={apiKey.created_at}>{apiKey.created_at}</time>
					<span data-testid="openai-key-usage">
						{t("settings:openaiApi.usageSummary", {
							days: usageDays,
							requests: sum.requests,
							tokens: sum.tokens,
							errors: sum.errors,
						})}
					</span>
				</span>
			}
			actions={
				<button type="button" className="provider-btn provider-btn-danger" onClick={() => onRevoke(apiKey.id)}>
					{t("settings:openaiApi.revoke")}
				</button>
			}
		>
			{apiKey.usage.length > 0 ? (
				<table className="w-full text-xs mt-2">
					<thead>
						<tr className="text-[var(--muted)] text-left">
							<th className="font-normal pr-2">{t("settings:openaiApi.usageModel")}</th>
							<th className="font-normal pr-2 text-right">{t("settings:openaiApi.usageRequests")}</th>
							<th className="font-normal pr-2 text-right">{t("settings:openaiApi.usageTokens")}</th>
							<th className="font-normal text-right">{t("settings:openaiApi.usageErrors")}</th>
						</tr>
					</thead>
					<tbody>
						{apiKey.usage.map((row) => (
							<tr key={row.model}>
								<td className="font-mono pr-2 break-all">{row.model}</td>
								<td className="pr-2 text-right">{row.requests}</td>
								<td className="pr-2 text-right">{row.input_tokens + row.output_tokens}</td>
								<td className="text-right">{row.errors}</td>
							</tr>
						))}
					</tbody>
				</table>
			) : undefined}
		</ListItem>
	);
}

function UsageExample({ baseUrl }: { baseUrl: string }): VNode {
	const curl = `curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer $ANTRE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "agent:main", "messages": [{"role": "user", "content": "Hello"}]}'`;
	return (
		<div className="rounded border border-[var(--border)] p-3 flex flex-col gap-1 max-w-form">
			<SubHeading title={t("settings:openaiApi.exampleHeading")} />
			<p className="text-xs text-[var(--muted)]">{t("settings:openaiApi.exampleText")}</p>
			<pre className="font-mono text-xs p-2 bg-[var(--bg)] rounded overflow-x-auto whitespace-pre">{curl}</pre>
		</div>
	);
}

// ── Section ─────────────────────────────────────────────────

export function OpenAiApiSection(): VNode {
	const [settings, setSettings] = useState<OpenAiApiSettings | null>(null);
	const [keys, setKeys] = useState<KeysPayload | null>(null);
	const [created, setCreated] = useState<CreatedKey | null>(null);
	const [error, setError] = useState<string | null>(null);

	function loadKeys(): Promise<void> {
		return requestJson<KeysPayload>("/api/openai-api/keys").then((payload) => {
			setKeys(payload);
			rerender();
		});
	}

	useEffect(() => {
		Promise.all([requestJson<OpenAiApiSettings>("/api/openai-api/settings"), loadKeys()])
			.then(([loaded]) => setSettings(loaded))
			.catch((e: Error) => setError(e.message))
			.finally(rerender);
	}, []);

	function onRevoke(id: number): void {
		setError(null);
		requestJson<{ ok: boolean }>(`/api/openai-api/keys/${id}`, { method: "DELETE" })
			.then(() => {
				if (created?.id === id) setCreated(null);
				return loadKeys();
			})
			.catch((e: Error) => {
				setError(e.message);
				rerender();
			});
	}

	if (!(settings && keys)) {
		return error ? (
			<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
				<SectionHeading title={t("settings:openaiApi.title")} />
				<StatusMessage error={error} />
			</div>
		) : (
			<Loading />
		);
	}

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:openaiApi.title")} subtitle={t("settings:openaiApi.intro")} />
			<StatusMessage error={error} />
			<SettingsForm settings={settings} onSaved={setSettings} />
			<div className="flex flex-col gap-2 max-w-form">
				<SubHeading title={t("settings:openaiApi.keysHeading")} />
				<p className="text-xs text-[var(--muted)]">{t("settings:openaiApi.keysIntro")}</p>
				{created ? (
					<div
						className="rounded border border-[var(--border)] bg-[var(--bg)] p-3 flex flex-col gap-1"
						data-testid="openai-new-key"
					>
						<div className="text-xs text-[var(--muted)]">{t("settings:openaiApi.copyWarning")}</div>
						<div className="flex items-center gap-2">
							<code className="font-mono text-xs break-all text-[var(--text-strong)]">{created.key}</code>
							<CopyButton text={created.key} small={true} />
						</div>
					</div>
				) : null}
				{keys.keys.length > 0 ? (
					<div className="flex flex-col gap-1.5">
						{keys.keys.map((apiKey) => (
							<KeyRow
								key={apiKey.id}
								apiKey={apiKey}
								agents={keys.agents}
								usageDays={keys.usage_days}
								onRevoke={onRevoke}
							/>
						))}
					</div>
				) : (
					<EmptyState message={t("settings:openaiApi.noKeys")} />
				)}
				<CreateKeyForm
					agents={keys.agents}
					onCreated={(key) => {
						setCreated(key);
						loadKeys().catch((e: Error) => setError(e.message));
					}}
				/>
			</div>
			<UsageExample baseUrl={`${window.location.origin}/v1`} />
		</div>
	);
}
