// ── MCP page ────────────────────────────────────────────────

import { signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { RichText } from "../components/RichText";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { IconButton } from "../components/ui/IconButton";
import { Notice } from "../components/ui/Notice";
import { confirmAction } from "../confirm";
import { onEvent } from "../events";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import type { RpcError } from "../types";
import { showToast } from "../ui";
import { ApprovalPolicy, policyLabel } from "./mcp/ApprovalPolicy";

// ── Types ────────────────────────────────────────────────────

interface McpServer {
	name: string;
	display_name?: string;
	state?: string;
	enabled?: boolean;
	transport?: string;
	command?: string;
	args?: string[];
	env_names?: string[];
	envNames?: string[];
	url?: string;
	headers?: Record<string, string>;
	header_names?: string[];
	headerNames?: string[];
	header_count?: number;
	headerCount?: number;
	tool_count?: number;
	auth_state?: string;
	request_timeout_secs?: number | null;
	configured_request_timeout_secs?: number;
	trust?: string;
	always_allow?: string[];
	/** Why the last start failed; absent once the server runs or is turned off. */
	last_error?: string;
}

interface McpTool {
	name: string;
	description?: string;
	annotations?: { readOnlyHint?: boolean };
}
interface FeaturedServer {
	name: string;
	repo?: string;
	desc: string;
	command?: string;
	args?: string[];
	transport?: string;
	url?: string;
	requiresConfig?: boolean;
	envKeys?: string[];
	hint?: string;
}

// ── Signals ─────────────────────────────────────────────────

const servers = signal<McpServer[]>([]);
const loading = signal(false);
const configLoading = signal(false);
const configSaving = signal(false);
const requestTimeoutSecs = signal("30");
const configDirty = signal(false);

async function refreshServers(): Promise<void> {
	loading.value = true;
	try {
		const res = await fetch("/api/mcp");
		if (res.ok) servers.value = (await res.json()) || [];
	} catch {
		const rpc = await sendRpc("mcp.list", {});
		if (rpc.ok) servers.value = (rpc.payload as McpServer[]) || [];
	}
	loading.value = false;
}

async function refreshConfig(): Promise<void> {
	configLoading.value = true;
	try {
		const res = await sendRpc("mcp.config.get", {});
		if (res?.ok && res.payload) {
			requestTimeoutSecs.value = String((res.payload as Record<string, number>).request_timeout_secs || 30);
			configDirty.value = false;
		}
	} finally {
		configLoading.value = false;
	}
}

function normalizeOptionalTimeout(rawValue: string): { ok: boolean; value: number | null; message?: string } {
	const trimmed = String(rawValue || "").trim();
	if (!trimmed) return { ok: true, value: null };
	if (!/^\d+$/.test(trimmed)) return { ok: false, value: null, message: t("mcp:timeoutPositive") };
	const parsed = Number.parseInt(trimmed, 10);
	if (!Number.isFinite(parsed) || parsed <= 0) return { ok: false, value: null, message: t("mcp:timeoutPositive") };
	return { ok: true, value: parsed };
}

function resolveTimeoutOrAbort(
	rawValue: string,
	setBusy: (v: boolean) => void,
): { ok: boolean; value?: number | null } {
	const parsed = normalizeOptionalTimeout(rawValue);
	if (!parsed.ok) {
		showToast(parsed.message || t("mcp:timeoutPositive"), "error");
		setBusy(false);
		return { ok: false };
	}
	return { ok: true, value: parsed.value };
}

async function saveConfig(): Promise<void> {
	const parsed = normalizeOptionalTimeout(requestTimeoutSecs.value);
	if (!parsed.ok || parsed.value === null) {
		showToast(t("mcp:requestTimeoutPositive"), "error");
		return;
	}
	configSaving.value = true;
	try {
		const res = await sendRpc("mcp.config.update", { request_timeout_secs: parsed.value });
		if (res?.ok) {
			requestTimeoutSecs.value = String((res.payload as Record<string, number>)?.request_timeout_secs || parsed.value);
			configDirty.value = false;
			showToast(t("mcp:settingsSaved"), "success");
		} else showToast(t("mcp:failedGeneric", { error: res?.error?.message || t("common:errors.unknown") }), "error");
	} finally {
		configSaving.value = false;
	}
}

function oauthCallbackUrl(): string {
	return `${window.location.origin}/auth/callback`;
}

async function addServer(payload: Record<string, unknown>): Promise<void> {
	const req = { ...payload };
	const transport = (payload.transport as string) || "stdio";
	if (transport === "sse" || transport === "streamable-http")
		(req as Record<string, string>).redirectUri = oauthCallbackUrl();
	const namesBefore = new Set(servers.value.map((server) => server.name));
	const res = await sendRpc("mcp.add", req);
	if (res?.ok) {
		const p = res.payload as Record<string, unknown>;
		showToast(t("mcp:addedServer", { name: p?.name || payload.name }), "success");
		if (p?.oauthPending && p?.authUrl) window.open(p.authUrl as string, "_blank", "noopener,noreferrer");
		await refreshServers();
		return;
	}
	await refreshServers();
	// A taken name gets a number, and a refused server is not listed at all.
	const added = servers.value.find((server) => !namesBefore.has(server.name));
	showStartFailure(added?.name, t("mcp:failedToAdd", { name: payload.name, error: failureReason(res?.error) }));
}

/** What the server said went wrong: the text of its error code alone is "internal error". */
function failureReason(error: RpcError | undefined): string {
	return error?.serverMessage || error?.message || t("common:errors.unknown");
}

/** The card keeps the reason of a failed start, so the toast only names the server. */
function showStartFailure(name: string | undefined, otherwise: string): void {
	const server = servers.value.find((entry) => entry.name === name);
	showToast(server?.last_error ? t("mcp:notStarted", { name: server.display_name || name }) : otherwise, "error");
}

function parseEnvLines(text: string): Record<string, string> {
	const env: Record<string, string> = {};
	if (!text) return env;
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const idx = trimmed.indexOf("=");
		if (idx > 0) env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
	}
	return env;
}

function parseNonEmptyEnvLines(text: string): Record<string, string> {
	return Object.fromEntries(Object.entries(parseEnvLines(text)).filter(([, value]) => value.length > 0));
}

function transportLabel(transport: string | undefined): string {
	if (transport === "streamable-http") return "streamable-http remote";
	return transport === "sse" ? "sse remote" : "stdio local";
}
function deriveNameFromCommand(cmdLine: string): string {
	const parts = cmdLine.trim().split(/\s+/).filter(Boolean);
	for (let i = parts.length - 1; i >= 0; i--) {
		const tk = parts[i];
		if (tk.startsWith("-")) continue;
		let base = tk.includes("/") ? tk.split("/").pop()! : tk;
		base = base
			.replace(/^mcp-server-/, "")
			.replace(/^server-/, "")
			.replace(/^mcp-/, "");
		if (base) return base.toLowerCase().replace(/[^a-z0-9-]/g, "-");
	}
	return parts[0] || "";
}
function deriveSseName(url: string): string {
	if (!url) return "";
	try {
		const parts = new URL(url.trim()).hostname.split(".").filter((p) => p !== "mcp" && p !== "www");
		return parts.length > 0 ? parts[0].toLowerCase() : "";
	} catch {
		return "";
	}
}
function remoteHeaderNames(server: McpServer): string[] {
	return (server.header_names || server.headerNames || (server.headers ? Object.keys(server.headers) : []))
		.filter((n) => typeof n === "string" && n.trim())
		.map((n) => n.trim());
}
function remoteHeaderCount(server: McpServer): number {
	const ec = server.header_count ?? server.headerCount;
	if (ec != null && Number.isFinite(ec) && ec >= 0) return ec;
	return remoteHeaderNames(server).length;
}
function remoteHeaderSummary(server: McpServer): string {
	const names = remoteHeaderNames(server);
	const count = remoteHeaderCount(server);
	if (!(count || names.length)) return "none configured";
	if (!names.length) return `${count} configured`;
	return `${names.join(", ")} (${count} total)`;
}

function stdioEnvNames(server: McpServer): string[] {
	return (server.env_names || server.envNames || [])
		.filter((n) => typeof n === "string" && n.trim())
		.map((n) => n.trim());
}

function stdioEnvSummary(server: McpServer): string {
	const names = stdioEnvNames(server);
	return names.length ? names.join(", ") : "none configured";
}

// ── Featured MCP servers ────────────────────────────────────

function featuredServers(): FeaturedServer[] {
	return [
		{
			name: "filesystem",
			repo: "modelcontextprotocol/servers",
			desc: t("mcp:featured.filesystemDesc"),
			command: "npx",
			args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
			requiresConfig: true,
			hint: t("mcp:featured.filesystemHint"),
		},
		{
			name: "memory",
			repo: "modelcontextprotocol/servers",
			desc: t("mcp:featured.memoryDesc"),
			command: "npx",
			args: ["-y", "@modelcontextprotocol/server-memory"],
		},
		{
			name: "github",
			repo: "modelcontextprotocol/servers",
			desc: t("mcp:featured.githubDesc"),
			command: "npx",
			args: ["-y", "@modelcontextprotocol/server-github"],
			requiresConfig: true,
			envKeys: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
			hint: t("mcp:featured.githubHint"),
		},
		{
			name: "linear",
			repo: "linear/linear",
			desc: t("mcp:featured.linearDesc"),
			transport: "sse",
			url: "https://mcp.linear.app/mcp",
			hint: t("mcp:oauthHint"),
		},
	];
}

// ── Components ──────────────────────────────────────────────

function StatusBadge({ state }: { state?: string }): VNode {
	const colors: Record<string, string> = {
		running: "bg-[var(--ok)]",
		stopped: "bg-[var(--muted)]",
		dead: "bg-[var(--error)]",
		connecting: "bg-[var(--warn)]",
	};
	return <span className={`inline-block w-2 h-2 rounded-full ${colors[state || "stopped"] || colors.stopped}`} />;
}

function FeaturedCard({ server: f }: { server: FeaturedServer }): VNode {
	const installing = useSignal(false);
	const configuring = useSignal(false);
	const argsVal = useSignal((f.args || []).join(" "));
	const envVal = useSignal((f.envKeys || []).map((k) => `${k}=`).join("\n"));
	const urlVal = useSignal(f.url || "");
	const headerVal = useSignal("");
	const timeoutVal = useSignal("");
	const needsConfig = Boolean(
		f.requiresConfig || f.envKeys?.length || f.transport === "sse" || f.transport === "streamable-http",
	);
	const isSse = f.transport === "sse" || f.transport === "streamable-http";

	function onAdd(): void {
		if (needsConfig && !configuring.value) {
			configuring.value = true;
			return;
		}
		installing.value = true;
		const tr = resolveTimeoutOrAbort(timeoutVal.value, (v) => {
			installing.value = v;
		});
		if (!tr.ok) return;
		if (isSse) {
			const url = (urlVal.value || "").trim();
			if (!url) {
				showToast(t("mcp:urlRequired"), "error");
				installing.value = false;
				return;
			}
			addServer({
				headers: parseEnvLines(headerVal.value),
				name: f.name,
				command: "",
				args: [],
				transport: "sse",
				url,
				request_timeout_secs: tr.value,
			}).finally(() => {
				installing.value = false;
				configuring.value = false;
			});
			return;
		}
		addServer({
			name: f.name,
			command: f.command,
			args: argsVal.value.split(/\s+/).filter(Boolean),
			env: parseEnvLines(envVal.value),
			request_timeout_secs: tr.value,
		}).finally(() => {
			installing.value = false;
			configuring.value = false;
		});
	}

	return (
		<div className="mb-1">
			<div className="provider-item">
				<div className="flex-1 min-w-0">
					<div className="provider-item-name font-mono text-sm">{f.name}</div>
					<div className="text-xs text-[var(--muted)] mt-0.5 flex gap-3 items-center">
						<span>{f.desc}</span>
						<span className="text-[0.6rem] px-1.5 py-px rounded-full bg-[var(--surface2)] text-[var(--muted)] font-medium">
							{transportLabel(f.transport)}
						</span>
					</div>
				</div>
				<button
					onClick={onAdd}
					disabled={installing.value}
					className="shrink-0 whitespace-nowrap provider-btn provider-btn-sm"
				>
					{installing.value
						? t("mcp:adding")
						: configuring.value
							? t("mcp:confirm")
							: needsConfig
								? t("common:actions.configure")
								: t("common:actions.add")}
				</button>
			</div>
			{configuring.value && (
				<div className="px-3 pb-3 border border-t-0 border-[var(--border)] rounded-b-[var(--radius-sm)]">
					{isSse ? (
						<>
							<div className="project-edit-group">
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:serverUrlLabel")}</div>
								<input
									type="text"
									value={urlVal.value}
									onInput={(e) => {
										urlVal.value = (e.target as HTMLInputElement).value;
									}}
									className="provider-key-input w-full font-mono"
								/>
							</div>
							<div className="project-edit-group">
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:headersLabel")}</div>
								<textarea
									value={headerVal.value}
									onInput={(e) => {
										headerVal.value = (e.target as HTMLTextAreaElement).value;
									}}
									rows={3}
									className="provider-key-input w-full resize-y font-mono text-sm"
								/>
							</div>
						</>
					) : (
						<>
							<div className="project-edit-group">
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:argumentsLabel")}</div>
								<input
									type="text"
									value={argsVal.value}
									onInput={(e) => {
										argsVal.value = (e.target as HTMLInputElement).value;
									}}
									className="provider-key-input w-full"
								/>
							</div>
							{f.envKeys?.length ? (
								<div className="project-edit-group">
									<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:envLabel")}</div>
									<textarea
										value={envVal.value}
										onInput={(e) => {
											envVal.value = (e.target as HTMLTextAreaElement).value;
										}}
										rows={f.envKeys.length}
										className="provider-key-input w-full resize-y"
									/>
								</div>
							) : null}
						</>
					)}
					<button
						onClick={() => {
							configuring.value = false;
						}}
						className="self-start provider-btn provider-btn-secondary provider-btn-sm"
					>
						{t("common:actions.cancel")}
					</button>
				</div>
			)}
		</div>
	);
}

function FeaturedSection(): VNode {
	return (
		<div>
			<div className="flex items-center justify-between mb-2">
				<h3 className="text-sm font-medium text-[var(--text-strong)]">{t("mcp:popularTitle")}</h3>
				<a
					href="https://github.com/modelcontextprotocol/servers"
					target="_blank"
					rel="noopener noreferrer"
					className="text-xs text-[var(--accent)] hover:underline"
				>
					{t("mcp:browseAll")}
				</a>
			</div>
			<div>
				{featuredServers().map((f) => (
					<FeaturedCard key={f.name} server={f} />
				))}
			</div>
		</div>
	);
}

function InstallBox(): VNode {
	const cmdLine = useSignal("");
	const envVal = useSignal("");
	const adding = useSignal(false);
	const showEnv = useSignal(false);
	const transportType = useSignal("stdio");
	const sseUrl = useSignal("");
	const sseHeaders = useSignal("");
	const timeoutVal = useSignal("");
	const displayNameVal = useSignal("");
	const isSse = transportType.value === "sse" || transportType.value === "streamable-http";
	const canAdd = isSse ? sseUrl.value.trim().length > 0 : cmdLine.value.trim().length > 0;
	const detectedName = isSse ? deriveSseName(sseUrl.value) : deriveNameFromCommand(cmdLine.value);

	function onAdd(): void {
		if (!canAdd) return;
		adding.value = true;
		const tr = resolveTimeoutOrAbort(timeoutVal.value, (v) => {
			adding.value = v;
		});
		if (!tr.ok) return;
		if (isSse) {
			addServer({
				name: detectedName || "remote",
				display_name: displayNameVal.value.trim() || null,
				command: "",
				args: [],
				headers: parseEnvLines(sseHeaders.value),
				transport: transportType.value,
				url: sseUrl.value.trim(),
				request_timeout_secs: tr.value,
			})
				.then(() => {
					sseUrl.value = "";
					sseHeaders.value = "";
					timeoutVal.value = "";
					displayNameVal.value = "";
				})
				.finally(() => {
					adding.value = false;
				});
			return;
		}
		const parts = cmdLine.value.trim().split(/\s+/).filter(Boolean);
		addServer({
			name: detectedName || parts[0],
			display_name: displayNameVal.value.trim() || null,
			command: parts[0],
			args: parts.slice(1),
			env: parseEnvLines(envVal.value),
			request_timeout_secs: tr.value,
		})
			.then(() => {
				cmdLine.value = "";
				envVal.value = "";
				timeoutVal.value = "";
				displayNameVal.value = "";
			})
			.finally(() => {
				adding.value = false;
			});
	}

	return (
		<div className="max-w-[600px] border-t border-[var(--border)] pt-4">
			<h3 className="text-sm font-medium text-[var(--text-strong)] mb-3">{t("mcp:addCustomTitle")}</h3>
			<div className="flex gap-2 mb-3">
				<button
					onClick={() => {
						transportType.value = "stdio";
					}}
					className={`provider-btn provider-btn-sm ${transportType.value === "stdio" ? "" : "provider-btn-secondary"}`}
				>
					{t("mcp:stdioLocal")}
				</button>
				<button
					onClick={() => {
						transportType.value = "sse";
					}}
					className={`provider-btn provider-btn-sm ${transportType.value === "sse" ? "" : "provider-btn-secondary"}`}
				>
					{t("mcp:sseRemote")}
				</button>
				<button
					onClick={() => {
						transportType.value = "streamable-http";
					}}
					className={`provider-btn provider-btn-sm ${transportType.value === "streamable-http" ? "" : "provider-btn-secondary"}`}
				>
					{t("mcp:streamableHttp")}
				</button>
			</div>
			{!isSse && (
				<div className="project-edit-group mb-2">
					<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:commandLabel")}</div>
					<input
						type="text"
						className="provider-key-input w-full font-mono"
						placeholder="npx -y mcp-remote https://..."
						value={cmdLine.value}
						onInput={(e) => {
							cmdLine.value = (e.target as HTMLInputElement).value;
						}}
						onKeyDown={(e) => {
							if ((e as KeyboardEvent).key === "Enter") onAdd();
						}}
					/>
				</div>
			)}
			{isSse && (
				<div className="project-edit-group mb-2">
					<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:serverUrlLabel")}</div>
					<input
						type="text"
						className="provider-key-input w-full font-mono"
						placeholder="https://mcp.linear.app/mcp"
						value={sseUrl.value}
						onInput={(e) => {
							sseUrl.value = (e.target as HTMLInputElement).value;
						}}
						onKeyDown={(e) => {
							if ((e as KeyboardEvent).key === "Enter") onAdd();
						}}
					/>
					<div className="text-xs text-[var(--muted)] mt-1">
						<RichText text={t("mcp:sseUrlHint")} />
					</div>
				</div>
			)}
			{isSse && (
				<div className="project-edit-group mb-2">
					<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:requestHeaders")}</div>
					<textarea
						className="provider-key-input w-full min-h-[72px] resize-y font-mono text-sm"
						rows={3}
						placeholder="Authorization=Bearer ..."
						value={sseHeaders.value}
						onInput={(e) => {
							sseHeaders.value = (e.target as HTMLTextAreaElement).value;
						}}
					/>
					<div className="text-xs text-[var(--muted)] mt-1">
						<RichText text={t("mcp:headersHint")} />
					</div>
				</div>
			)}
			{showEnv.value && (
				<div className="project-edit-group mb-2">
					<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:envLabel")}</div>
					<textarea
						className="provider-key-input w-full min-h-[60px] resize-y font-mono text-sm"
						rows={3}
						value={envVal.value}
						onInput={(e) => {
							envVal.value = (e.target as HTMLTextAreaElement).value;
						}}
					/>
				</div>
			)}
			<div className="project-edit-group mb-2">
				<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:timeoutOverrideOptional")}</div>
				<input
					type="number"
					className="provider-key-input w-full font-mono"
					min="1"
					step="1"
					placeholder={t("mcp:useGlobalDefault")}
					value={timeoutVal.value}
					onInput={(e) => {
						timeoutVal.value = (e.target as HTMLInputElement).value;
					}}
				/>
			</div>
			<div className="flex gap-2 items-center">
				<button className="provider-btn" onClick={onAdd} disabled={adding.value || !canAdd}>
					{adding.value ? t("mcp:adding") : t("common:actions.add")}
				</button>
				{!isSse && (
					<button
						onClick={() => {
							showEnv.value = !showEnv.value;
						}}
						className="provider-btn provider-btn-secondary provider-btn-sm whitespace-nowrap"
					>
						{showEnv.value ? t("mcp:hideEnvVars") : t("mcp:showEnvVars")}
					</button>
				)}
			</div>
		</div>
	);
}

function ServerCard({ server }: { server: McpServer }): VNode {
	const expanded = useSignal(false);
	const tools = useSignal<McpTool[] | null>(null);
	const toggling = useSignal(false);
	const restarting = useSignal(false);
	const authing = useSignal(false);
	const editing = useSignal(false);
	const editTransport = useSignal("stdio");
	const editCmd = useSignal("");
	const editArgs = useSignal("");
	const editEnv = useSignal("");
	const editUrl = useSignal("");
	const editHeaders = useSignal("");
	const editDisplayName = useSignal("");
	const clearHeaders = useSignal(false);
	const clearEnv = useSignal(false);
	const editTimeout = useSignal("");
	const saving = useSignal(false);
	const isSse = (server.transport || "stdio") === "sse" || (server.transport || "stdio") === "streamable-http";

	async function toggleTools(): Promise<void> {
		expanded.value = !expanded.value;
		if (expanded.value && !tools.value) {
			const res = await sendRpc("mcp.tools", { name: server.name });
			if (res.ok) tools.value = (res.payload as McpTool[]) || [];
		}
	}
	async function toggleEnabled(): Promise<void> {
		toggling.value = true;
		const method = server.enabled ? "mcp.disable" : "mcp.enable";
		const payload = server.enabled ? { name: server.name } : { name: server.name, redirectUri: oauthCallbackUrl() };
		const res = await sendRpc(method, payload);
		if (res?.ok) {
			const p = res.payload as Record<string, unknown>;
			if (p?.oauthPending) {
				showToast(t("mcp:oauthRequiredFor", { name: server.name }), "success");
				if (p?.authUrl) window.open(p.authUrl as string, "_blank", "noopener,noreferrer");
			} else
				showToast(t(server.enabled ? "mcp:serverDisabled" : "mcp:serverEnabled", { name: server.name }), "success");
		}
		await refreshServers();
		if (!res?.ok) {
			showStartFailure(server.name, t("mcp:failedGeneric", { error: failureReason(res?.error) }));
		}
		toggling.value = false;
	}
	async function restart(): Promise<void> {
		restarting.value = true;
		const res = await sendRpc("mcp.restart", { name: server.name });
		await refreshServers();
		if (res?.ok) showToast(t("mcp:restarted", { name: server.name }), "success");
		else {
			showStartFailure(server.name, t("mcp:failedGeneric", { error: failureReason(res?.error) }));
		}
		restarting.value = false;
	}
	async function reauth(e: Event): Promise<void> {
		e.stopPropagation();
		authing.value = true;
		const res = await sendRpc("mcp.reauth", { name: server.name, redirectUri: oauthCallbackUrl() });
		if (res?.ok) {
			const p = res.payload as Record<string, unknown>;
			showToast(t("mcp:oauthStarted", { name: server.name }), "success");
			if (p?.authUrl) window.open(p.authUrl as string, "_blank", "noopener,noreferrer");
		} else showToast(t("mcp:reauthFailed", { error: res?.error?.message || t("common:errors.unknown") }), "error");
		await refreshServers();
		authing.value = false;
	}
	function startEdit(e: Event): void {
		e.stopPropagation();
		editTransport.value = server.transport || "stdio";
		editCmd.value = server.command || "";
		editArgs.value = (server.args || []).join(" ");
		editEnv.value = stdioEnvNames(server)
			.map((k) => `${k}=`)
			.join("\n");
		editUrl.value = "";
		editHeaders.value = "";
		clearHeaders.value = false;
		clearEnv.value = false;
		editTimeout.value = server.request_timeout_secs == null ? "" : String(server.request_timeout_secs);
		editDisplayName.value = server.display_name || "";
		editing.value = true;
	}
	async function saveEdit(): Promise<void> {
		saving.value = true;
		try {
			const tr = resolveTimeoutOrAbort(editTimeout.value, (v) => {
				saving.value = v;
			});
			if (!tr.ok) return;
			const transport = editTransport.value;
			const isSseEdit = transport === "sse" || transport === "streamable-http";
			let payload: Record<string, unknown>;
			if (isSseEdit) {
				payload = {
					name: server.name,
					transport,
					request_timeout_secs: tr.value,
					command: "",
					args: [],
					display_name: editDisplayName.value.trim() || null,
				};
				if (editUrl.value.trim()) payload.url = editUrl.value.trim();
				if (clearHeaders.value) payload.headers = {};
				else if (editHeaders.value.trim()) payload.headers = parseEnvLines(editHeaders.value);
			} else {
				const cmd = editCmd.value.trim();
				if (!cmd) {
					showToast(t("mcp:commandRequired"), "error");
					return;
				}
				payload = {
					name: server.name,
					transport,
					request_timeout_secs: tr.value,
					command: cmd,
					args: editArgs.value.split(/\s+/).filter(Boolean),
					headers: {},
					url: null,
					display_name: editDisplayName.value.trim() || null,
				};
				if (clearEnv.value) payload.env = {};
				else {
					const envUpdates = parseNonEmptyEnvLines(editEnv.value);
					if (Object.keys(envUpdates).length) payload.env = envUpdates;
				}
			}
			const res = await sendRpc("mcp.update", payload);
			if (res?.ok) {
				showToast(t("mcp:updated", { name: server.name }), "success");
				editing.value = false;
			} else showToast(t("mcp:failedGeneric", { error: res?.error?.message || t("common:errors.unknown") }), "error");
			await refreshServers();
		} finally {
			saving.value = false;
		}
	}
	function remove(e: Event): void {
		e.stopPropagation();
		confirmAction({
			title: t("mcp:removeConfirm", { name: server.name }),
			text: t("mcp:removeConfirmText", { name: server.name }),
			confirmLabel: t("common:actions.remove"),
			tone: "danger",
		}).then((yes) => {
			if (!yes) return;
			sendRpc("mcp.remove", { name: server.name }).then(() => {
				showToast(t("mcp:removed", { name: server.name }), "success");
				refreshServers();
			});
		});
	}

	const needsReauth = server.auth_state === "awaiting_browser" || server.auth_state === "failed";
	const notStarted =
		server.enabled && !needsReauth && (server.state || "stopped") === "stopped" ? server.last_error : undefined;
	const displayName = server.display_name || server.name;
	const showTechnical = server.display_name && server.display_name !== server.name;
	const currentSafeUrl = typeof server.url === "string" ? server.url.trim() : "";
	const currentHeaderSummary = remoteHeaderSummary(server);
	const currentEnvSummary = stdioEnvSummary(server);

	return (
		<div className="skills-repo-card">
			<div className="skills-repo-header" onClick={toggleTools}>
				<div className="flex items-center gap-2">
					<span
						className={`text-[0.65rem] text-[var(--muted)] transition-transform duration-150 ${expanded.value ? "rotate-90" : ""}`}
					>
						{"\u25B6"}
					</span>
					<StatusBadge state={server.state} />
					<span className="text-sm font-medium text-[var(--text-strong)]">{displayName}</span>
					{showTechnical && (
						<span className="text-[0.62rem] px-1.5 py-px rounded-full bg-[var(--surface2)] text-[var(--muted)] font-mono">
							{server.name}
						</span>
					)}
					{notStarted ? (
						<Badge tone="error" size="sm">
							{t("mcp:didNotStart")}
						</Badge>
					) : (
						<span className="text-[0.62rem] px-1.5 py-px rounded-full bg-[var(--surface2)] text-[var(--muted)] font-medium">
							{server.state || "stopped"}
						</span>
					)}
					<span className="text-[0.62rem] px-1.5 py-px rounded-full bg-[var(--surface2)] text-[var(--muted)] font-medium">
						{transportLabel(server.transport)}
					</span>
					<span className="text-xs text-[var(--muted)]">{t("mcp:toolCountLabel", { count: server.tool_count })}</span>
					<span className="text-[0.62rem] px-1.5 py-px rounded-full bg-[var(--surface2)] text-[var(--muted)] font-medium">
						{policyLabel(server.trust)}
					</span>
					{needsReauth && (
						<span className="text-[0.62rem] px-1.5 py-px rounded-full bg-state-error text-ground font-medium">
							{server.auth_state === "failed" ? t("mcp:authFailed") : t("mcp:oauthRequired")}
						</span>
					)}
				</div>
				<div className="flex items-center gap-1.5">
					{needsReauth && (
						<button onClick={reauth} disabled={authing.value} className="provider-btn provider-btn-sm">
							{authing.value ? "\u2026" : t("mcp:reauth")}
						</button>
					)}
					<IconButton icon="edit" label={t("mcp:edit")} onClick={startEdit} />
					<button
						onClick={(e) => {
							e.stopPropagation();
							toggleEnabled();
						}}
						disabled={toggling.value}
						className={`provider-btn provider-btn-sm ${server.enabled ? "provider-btn-secondary" : ""}`}
					>
						{toggling.value ? "\u2026" : server.enabled ? t("common:actions.disable") : t("common:actions.enable")}
					</button>
					<IconButton
						icon="refresh"
						label={t("mcp:restart")}
						disabled={!server.enabled || restarting.value}
						onClick={(e) => {
							e.stopPropagation();
							restart();
						}}
					/>
					<IconButton icon="trash" tone="danger" label={t("common:actions.remove")} onClick={remove} />
				</div>
			</div>
			{notStarted ? (
				<Notice
					tone="error"
					live="off"
					className="mt-2"
					title={t("mcp:didNotStartTitle")}
					actions={
						<Button size="sm" busy={restarting.value} onClick={restart}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					<span className="font-mono text-xs break-words">{notStarted}</span>
				</Notice>
			) : null}
			{editing.value && (
				<div
					className="px-3 pb-3 border border-t-0 border-[var(--border)] rounded-b-[var(--radius-sm)]"
					onClick={(e) => e.stopPropagation()}
				>
					<div className="project-edit-group mb-2 mt-2">
						<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:transport")}</div>
						<div className="flex gap-2">
							<button
								onClick={() => {
									editTransport.value = "stdio";
								}}
								className={`provider-btn provider-btn-sm ${editTransport.value === "stdio" ? "" : "provider-btn-secondary"}`}
							>
								Stdio
							</button>
							<button
								onClick={() => {
									editTransport.value = "sse";
								}}
								className={`provider-btn provider-btn-sm ${editTransport.value === "sse" ? "" : "provider-btn-secondary"}`}
							>
								SSE
							</button>
							<button
								onClick={() => {
									editTransport.value = "streamable-http";
								}}
								className={`provider-btn provider-btn-sm ${editTransport.value === "streamable-http" ? "" : "provider-btn-secondary"}`}
							>
								{t("mcp:streamableHttp")}
							</button>
						</div>
					</div>
					{editTransport.value === "sse" || editTransport.value === "streamable-http" ? (
						<>
							<div className="project-edit-group mb-2">
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:currentUrl")}</div>
								<div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-xs font-mono text-[var(--text)]">
									{currentSafeUrl || t("mcp:urlHidden")}
								</div>
								<div className="text-xs text-[var(--muted)] mt-2 mb-1">{t("mcp:replaceUrl")}</div>
								<input
									type="text"
									className="provider-key-input w-full font-mono"
									value={editUrl.value}
									placeholder={currentSafeUrl || "https://mcp.example.com/mcp"}
									onInput={(e) => {
										editUrl.value = (e.target as HTMLInputElement).value;
									}}
								/>
								<div className="text-xs text-[var(--muted)] mt-1">
									<RichText text={t("mcp:replaceUrlHint")} />
								</div>
							</div>
							<div className="project-edit-group mb-2">
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:currentHeaders")}</div>
								<div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-xs font-mono text-[var(--text)]">
									{currentHeaderSummary}
								</div>
								<div className="mt-2">
									<button
										onClick={() => {
											clearHeaders.value = !clearHeaders.value;
										}}
										className="provider-btn provider-btn-secondary provider-btn-sm"
									>
										{clearHeaders.value ? t("mcp:keepHeaders") : t("mcp:clearHeaders")}
									</button>
								</div>
								<div className="text-xs text-[var(--muted)] mt-2 mb-1">{t("mcp:replaceHeaders")}</div>
								<textarea
									className="provider-key-input w-full min-h-[72px] resize-y font-mono text-sm"
									rows={3}
									placeholder="Authorization=Bearer ..."
									value={editHeaders.value}
									disabled={clearHeaders.value}
									onInput={(e) => {
										editHeaders.value = (e.target as HTMLTextAreaElement).value;
									}}
								/>
								<div className="text-xs text-[var(--muted)] mt-1">
									{clearHeaders.value ? t("mcp:clearHeadersWarning") : <RichText text={t("mcp:replaceHeadersHint")} />}
								</div>
							</div>
						</>
					) : (
						<>
							<div className="project-edit-group mb-2">
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:commandLabel")}</div>
								<input
									type="text"
									className="provider-key-input w-full font-mono"
									value={editCmd.value}
									onInput={(e) => {
										editCmd.value = (e.target as HTMLInputElement).value;
									}}
								/>
							</div>
							<div className="project-edit-group mb-2">
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:argumentsLabel")}</div>
								<input
									type="text"
									className="provider-key-input w-full font-mono"
									value={editArgs.value}
									onInput={(e) => {
										editArgs.value = (e.target as HTMLInputElement).value;
									}}
								/>
							</div>
							<div className="project-edit-group mb-2">
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:currentEnv")}</div>
								<div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-xs font-mono text-[var(--text)] mb-2">
									{currentEnvSummary}
								</div>
								<div className="mb-2">
									<button
										onClick={() => {
											clearEnv.value = !clearEnv.value;
										}}
										className="provider-btn provider-btn-secondary provider-btn-sm"
									>
										{clearEnv.value ? t("mcp:keepEnv") : t("mcp:clearEnv")}
									</button>
								</div>
								<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:replaceEnv")}</div>
								<textarea
									className="provider-key-input w-full min-h-[40px] resize-y font-mono text-sm"
									rows={2}
									value={editEnv.value}
									disabled={clearEnv.value}
									onInput={(e) => {
										editEnv.value = (e.target as HTMLTextAreaElement).value;
									}}
								/>
								<div className="text-xs text-[var(--muted)] mt-1">
									{clearEnv.value ? t("mcp:clearEnvWarning") : t("mcp:envHint")}
								</div>
							</div>
						</>
					)}
					<div className="project-edit-group mb-2">
						<div className="text-xs text-[var(--muted)] mb-1">{t("mcp:timeoutOverride")}</div>
						<input
							type="number"
							className="provider-key-input w-full font-mono"
							min="1"
							step="1"
							placeholder={t("mcp:useGlobalDefault")}
							value={editTimeout.value}
							onInput={(e) => {
								editTimeout.value = (e.target as HTMLInputElement).value;
							}}
						/>
					</div>
					<div className="flex gap-2">
						<button className="provider-btn" onClick={saveEdit} disabled={saving.value}>
							{saving.value ? t("common:actions.saving") : t("common:actions.save")}
						</button>
						<button
							onClick={() => {
								editing.value = false;
							}}
							className="provider-btn provider-btn-secondary provider-btn-sm"
						>
							{t("common:actions.cancel")}
						</button>
					</div>
				</div>
			)}
			{expanded.value && (
				<div className="skills-repo-detail" style={{ display: "block" }}>
					<ApprovalPolicy
						serverName={server.name}
						trust={server.trust}
						alwaysAllow={server.always_allow || []}
						onSaved={(message, ok) => {
							showToast(message, ok ? "success" : "error");
							void refreshServers();
						}}
					/>
					{isSse ? (
						<div>
							<div className="flex items-center gap-1.5 py-1.5 text-xs text-[var(--muted)]">
								<span className="opacity-60">URL</span>
								<code className="font-mono text-[var(--text)]">{currentSafeUrl || t("mcp:hidden")}</code>
							</div>
							<div className="flex items-center gap-1.5 py-1.5 text-xs text-[var(--muted)]">
								<span className="opacity-60">{t("mcp:headersShort")}</span>
								<code className="font-mono text-[var(--text)]">{currentHeaderSummary}</code>
							</div>
						</div>
					) : (
						<div>
							<div className="flex items-center gap-1.5 py-1.5 text-xs text-[var(--muted)]">
								<span className="opacity-60">$</span>
								<code className="font-mono text-[var(--text)]">
									{server.command} {(server.args || []).join(" ")}
								</code>
							</div>
							<div className="flex items-center gap-1.5 py-1.5 text-xs text-[var(--muted)]">
								<span className="opacity-60">ENV</span>
								<code className="font-mono text-[var(--text)]">{currentEnvSummary}</code>
							</div>
						</div>
					)}
					{!tools.value && <div className="text-[var(--muted)] text-sm py-2">{t("mcp:loadingTools")}</div>}
					{tools.value && tools.value.length > 0 && (
						<div className="max-h-[360px] overflow-y-auto">
							{tools.value.map((tool) => (
								<div
									key={tool.name}
									className="flex items-center justify-between py-1.5 border-b border-[var(--border)]"
								>
									<div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
										<span className="font-mono text-sm font-medium text-[var(--text-strong)] whitespace-nowrap">
											{tool.name}
										</span>
										{tool.annotations?.readOnlyHint && (
											<span className="text-[0.62rem] px-1.5 py-px rounded-full bg-[var(--surface2)] text-[var(--muted)] font-medium">
												{t("mcp:readOnly")}
											</span>
										)}
										{tool.description && (
											<span className="text-[var(--muted)] text-xs overflow-hidden text-ellipsis whitespace-nowrap">
												{tool.description}
											</span>
										)}
									</div>
								</div>
							))}
						</div>
					)}
					{tools.value && tools.value.length === 0 && (
						<div className="text-[var(--muted)] text-sm py-2">{t("mcp:noTools")}</div>
					)}
				</div>
			)}
		</div>
	);
}

function ConfiguredServersSection(): VNode {
	return (
		<div>
			<h3 className="text-sm font-medium text-[var(--text-strong)] mb-2">{t("mcp:configuredTitle")}</h3>
			<div>
				{(!servers.value || servers.value.length === 0) && !loading.value && (
					<div className="p-3 text-[var(--muted)] text-sm">{t("mcp:noServers")}</div>
				)}
				{servers.value.map((s) => (
					<ServerCard key={s.name} server={s} />
				))}
			</div>
		</div>
	);
}

function ConfigSection(): VNode {
	return (
		<div className="max-w-[600px] bg-[var(--surface2)] border border-[var(--border)] rounded-[var(--radius)] px-5 py-4">
			<div className="flex items-center justify-between gap-3 mb-2">
				<h3 className="text-sm font-medium text-[var(--text-strong)]">{t("mcp:requestTimeout")}</h3>
				<button
					className="provider-btn provider-btn-secondary provider-btn-sm"
					onClick={refreshConfig}
					disabled={configLoading.value || configSaving.value}
				>
					{configLoading.value ? t("common:status.loading") : t("common:actions.reload")}
				</button>
			</div>
			<p className="text-xs text-[var(--muted)] mb-3">{t("mcp:requestTimeoutHint")}</p>
			<div className="flex flex-wrap items-end gap-3">
				<label className="flex flex-col gap-1">
					<span className="text-xs text-[var(--muted)]">{t("mcp:timeoutSeconds")}</span>
					<input
						type="number"
						min="1"
						step="1"
						value={requestTimeoutSecs.value}
						onInput={(e) => {
							requestTimeoutSecs.value = (e.target as HTMLInputElement).value;
							configDirty.value = true;
						}}
						className="provider-key-input w-[140px]"
					/>
				</label>
				<button
					className="provider-btn provider-btn-sm"
					onClick={saveConfig}
					disabled={configSaving.value || configLoading.value || !configDirty.value}
				>
					{configSaving.value ? t("common:actions.saving") : t("common:actions.save")}
				</button>
			</div>
		</div>
	);
}

function McpPageComponent(): VNode {
	useEffect(() => {
		refreshServers();
		refreshConfig();
		const off = onEvent("mcp.status", (payload: unknown) => {
			if (Array.isArray(payload)) servers.value = payload as McpServer[];
		});
		return off;
	}, []);

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<div className="flex items-center gap-3">
				<h2 className="text-lg font-medium text-[var(--text-strong)]">{t("mcp:title")}</h2>
				<button className="provider-btn provider-btn-secondary provider-btn-sm" onClick={refreshServers}>
					{t("mcp:refresh")}
				</button>
			</div>
			<div className="max-w-[600px] bg-[var(--surface2)] border border-[var(--border)] rounded-[var(--radius)] px-5 py-4 leading-relaxed">
				<p className="text-sm text-[var(--text)] mb-2.5">
					<strong className="text-[var(--text-strong)]">{t("mcp:introTitle")}</strong> {t("mcp:introShort")}
				</p>
				<div className="flex items-center gap-2 my-3 px-3.5 py-2.5 bg-[var(--surface)] rounded-[var(--radius-sm)] font-mono text-xs text-[var(--text-strong)]">
					<span className="opacity-50">{t("mcp:flowAgent")}</span>
					<span className="text-[var(--accent)]">&rarr;</span>
					<span>{t("mcp:flowAntre")}</span>
					<span className="text-[var(--accent)]">&rarr;</span>
					<span>{t("mcp:flowLocalRemote")}</span>
					<span className="text-[var(--accent)]">&rarr;</span>
					<span className="opacity-50">{t("mcp:flowExternalApi")}</span>
				</div>
				<p className="text-xs text-[var(--muted)]">
					<RichText text={t("mcp:supportsBoth")} />
				</p>
			</div>
			<div className="skills-warn max-w-[600px]">
				<div className="skills-warn-title">
					{"\u26a0\ufe0f"} {t("mcp:trustTitle")}
				</div>
				<div>
					<RichText text={t("mcp:trustLocal")} />
				</div>
				<div className="mt-1">{t("mcp:trustRemote")}</div>
			</div>
			<ConfigSection />
			<InstallBox />
			<FeaturedSection />
			<ConfiguredServersSection />
			{loading.value && servers.value.length === 0 && (
				<div className="p-6 text-center text-[var(--muted)] text-sm">{t("mcp:loadingServers")}</div>
			)}
		</div>
	);
}

// ── Exported init/teardown ──────────────────────────────────

let _mcpContainer: HTMLElement | null = null;

export function initMcp(container: HTMLElement): void {
	_mcpContainer = container;
	container.style.cssText = "flex-direction:column;padding:0;overflow:hidden;";
	render(<McpPageComponent />, container);
}

export function teardownMcp(): void {
	if (_mcpContainer) render(null, _mcpContainer);
	_mcpContainer = null;
}
