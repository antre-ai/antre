// Data of the MCP page: the servers, their settings and the calls that change them.

import { signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import type { RpcError } from "../../types";
import { showToast } from "../../ui";

export interface McpServer {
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

export interface McpTool {
	name: string;
	description?: string;
	annotations?: { readOnlyHint?: boolean };
}

export interface FeaturedServer {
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

export const servers = signal<McpServer[]>([]);
export const serversLoading = signal(false);
export const configLoading = signal(false);
export const configSaving = signal(false);
export const requestTimeoutSecs = signal("30");
export const configDirty = signal(false);

export async function refreshServers(): Promise<void> {
	serversLoading.value = true;
	try {
		const res = await fetch("/api/mcp");
		if (res.ok) servers.value = (await res.json()) || [];
	} catch {
		const rpc = await sendRpc("mcp.list", {});
		if (rpc.ok) servers.value = (rpc.payload as McpServer[]) || [];
	}
	serversLoading.value = false;
}

export async function refreshConfig(): Promise<void> {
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

export function resolveTimeoutOrAbort(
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

export async function saveConfig(): Promise<void> {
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

export function oauthCallbackUrl(): string {
	return `${window.location.origin}/auth/callback`;
}

export async function addServer(payload: Record<string, unknown>): Promise<void> {
	const req = { ...payload };
	if (isRemote(payload.transport as string | undefined)) req.redirectUri = oauthCallbackUrl();
	const namesBefore = new Set(servers.value.map((server) => server.name));
	const res = await sendRpc("mcp.add", req);
	if (res?.ok) {
		const added = res.payload as Record<string, unknown>;
		showToast(t("mcp:addedServer", { name: added?.name || payload.name }), "success");
		if (added?.oauthPending && added?.authUrl) window.open(added.authUrl as string, "_blank", "noopener,noreferrer");
		await refreshServers();
		return;
	}
	await refreshServers();
	// A taken name gets a number, and a refused server is not listed at all.
	const added = servers.value.find((server) => !namesBefore.has(server.name));
	showStartFailure(added?.name, t("mcp:failedToAdd", { name: payload.name, error: failureReason(res?.error) }));
}

/** What the server said went wrong: the text of its error code alone is "internal error". */
export function failureReason(error: RpcError | undefined): string {
	return error?.serverMessage || error?.message || t("common:errors.unknown");
}

/** The card keeps the reason of a failed start, so the toast only names the server. */
export function showStartFailure(name: string | undefined, otherwise: string): void {
	const server = servers.value.find((entry) => entry.name === name);
	showToast(server?.last_error ? t("mcp:notStarted", { name: server.display_name || name }) : otherwise, "error");
}

export function parseEnvLines(text: string): Record<string, string> {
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

export function parseNonEmptyEnvLines(text: string): Record<string, string> {
	return Object.fromEntries(Object.entries(parseEnvLines(text)).filter(([, value]) => value.length > 0));
}

export type Transport = "stdio" | "sse" | "streamable-http";

export function transportOptions(): Array<{ value: Transport; label: string }> {
	return [
		{ value: "stdio", label: t("mcp:stdioLocal") },
		{ value: "sse", label: t("mcp:sseRemote") },
		{ value: "streamable-http", label: t("mcp:streamableHttp") },
	];
}

export function isRemote(transport: string | undefined): boolean {
	return transport === "sse" || transport === "streamable-http";
}

export function transportOf(value: string | undefined): Transport {
	return value === "sse" || value === "streamable-http" ? value : "stdio";
}

export function transportLabel(transport: string | undefined): string {
	const current = transportOf(transport);
	return transportOptions().find((option) => option.value === current)?.label ?? current;
}

export function deriveNameFromCommand(cmdLine: string): string {
	const parts = cmdLine.trim().split(/\s+/).filter(Boolean);
	for (let i = parts.length - 1; i >= 0; i--) {
		const part = parts[i];
		if (part.startsWith("-")) continue;
		let base = part.slice(part.lastIndexOf("/") + 1);
		base = base
			.replace(/^mcp-server-/, "")
			.replace(/^server-/, "")
			.replace(/^mcp-/, "");
		if (base) return base.toLowerCase().replace(/[^a-z0-9-]/g, "-");
	}
	return parts[0] || "";
}

export function deriveSseName(url: string): string {
	if (!url) return "";
	try {
		const parts = new URL(url.trim()).hostname.split(".").filter((part) => part !== "mcp" && part !== "www");
		return parts.length > 0 ? parts[0].toLowerCase() : "";
	} catch {
		return "";
	}
}

function cleanNames(names: string[]): string[] {
	return names.filter((name) => typeof name === "string" && name.trim()).map((name) => name.trim());
}

function remoteHeaderNames(server: McpServer): string[] {
	return cleanNames(server.header_names || server.headerNames || (server.headers ? Object.keys(server.headers) : []));
}

function remoteHeaderCount(server: McpServer): number {
	const count = server.header_count ?? server.headerCount;
	if (count != null && Number.isFinite(count) && count >= 0) return count;
	return remoteHeaderNames(server).length;
}

export function remoteHeaderSummary(server: McpServer): string {
	const names = remoteHeaderNames(server);
	const count = remoteHeaderCount(server);
	if (!(count || names.length)) return t("mcp:noneConfigured");
	if (!names.length) return t("mcp:configuredCount", { count });
	return t("mcp:namesWithTotal", { names: names.join(", "), count });
}

export function stdioEnvNames(server: McpServer): string[] {
	return cleanNames(server.env_names || server.envNames || []);
}

export function stdioEnvSummary(server: McpServer): string {
	return stdioEnvNames(server).join(", ") || t("mcp:noneConfigured");
}

export function featuredServers(): FeaturedServer[] {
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
