// Data of the MCP page: the servers, their settings and the calls that change them.

import { signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import type { RpcError } from "../../types";
import { showToast } from "../../ui";

/** A first start may download the server (`npx`), which takes more than the usual wait. */
export const START_TIMEOUT_MS = 60_000;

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
	/** Started by a mod: it is not in the list of the user, and only the mod can change it. */
	managed?: boolean;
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
	envKeys?: string[];
	/** Help with the arguments, the variables or the whole server. */
	argsHint?: string;
	envHint?: string;
	note?: string;
}

/** What came of an add of `name`. A server can be saved and still not start: `saved` is then its entry in the list. */
export type AddOutcome = { ok: true } | { ok: false; name: string; saved?: McpServer; reason: string };

export const servers = signal<McpServer[]>([]);
export const serversLoading = signal(true);
export const serversError = signal<string | null>(null);
/** Asks the row of this server to open its settings. */
export const serverToEdit = signal<string | null>(null);
export const configLoading = signal(false);
export const configSaving = signal(false);
export const configError = signal<string | null>(null);
export const requestTimeoutSecs = signal("");
export const timeoutError = signal<string | null>(null);
export const configDirty = signal(false);

export function showServers(list: McpServer[]): void {
	servers.value = list;
	serversError.value = null;
}

async function listOverHttp(): Promise<McpServer[] | null> {
	try {
		const res = await fetch("/api/mcp");
		return res.ok ? ((await res.json()) as McpServer[] | null) || [] : null;
	} catch {
		return null;
	}
}

export async function refreshServers(): Promise<void> {
	serversLoading.value = true;
	const list = await listOverHttp();
	if (list) showServers(list);
	else {
		const res = await sendRpc<McpServer[]>("mcp.list", {});
		if (res.ok) showServers(res.payload || []);
		else serversError.value = failureReason(res.error);
	}
	serversLoading.value = false;
}

interface McpConfig {
	request_timeout_secs?: number;
}

export async function refreshConfig(): Promise<void> {
	configLoading.value = true;
	try {
		const res = await sendRpc<McpConfig>("mcp.config.get", {});
		if (res.ok) {
			requestTimeoutSecs.value = String(res.payload?.request_timeout_secs || 30);
			configDirty.value = false;
			timeoutError.value = null;
			configError.value = null;
		} else configError.value = failureReason(res.error);
	} finally {
		configLoading.value = false;
	}
}

/** An empty field follows the general setting: `null`. */
export function parseTimeout(text: string): { value: number | null } | { error: string } {
	const trimmed = text.trim();
	if (!trimmed) return { value: null };
	const value = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : 0;
	return value > 0 ? { value } : { error: t("mcp:timeoutPositive") };
}

export async function saveConfig(): Promise<void> {
	const parsed = parseTimeout(requestTimeoutSecs.value || "0");
	if ("error" in parsed) {
		timeoutError.value = parsed.error;
		return;
	}
	configSaving.value = true;
	try {
		const res = await sendRpc<McpConfig>("mcp.config.update", { request_timeout_secs: parsed.value });
		if (res.ok) {
			requestTimeoutSecs.value = String(res.payload?.request_timeout_secs || parsed.value);
			configDirty.value = false;
			showToast(t("mcp:settingsSaved"), "success");
		} else timeoutError.value = t("common:errors.failed", { error: failureReason(res.error) });
	} finally {
		configSaving.value = false;
	}
}

export function oauthCallbackUrl(): string {
	return `${window.location.origin}/auth/callback`;
}

export async function addServer(payload: Record<string, unknown>): Promise<AddOutcome> {
	const req = { ...payload };
	if (isRemote(payload.transport as string | undefined)) req.redirectUri = oauthCallbackUrl();
	const namesBefore = new Set(servers.value.map((server) => server.name));
	const label = String(payload.display_name || payload.name);
	const res = await sendRpc("mcp.add", req, START_TIMEOUT_MS);
	await refreshServers();
	if (res?.ok) {
		const added = res.payload as Record<string, unknown>;
		showToast(t("mcp:addedServer", { name: payload.display_name || added?.name || payload.name }), "success");
		if (added?.oauthPending && added?.authUrl) window.open(added.authUrl as string, "_blank", "noopener,noreferrer");
		return { ok: true };
	}
	// A taken name gets a number, and a refused server is not listed at all.
	const saved = servers.value.find((server) => !namesBefore.has(server.name));
	return { ok: false, name: label, saved, reason: saved?.last_error || failureReason(res?.error) };
}

export function listedServer(name: string): McpServer | undefined {
	return servers.value.find((server) => server.name === name);
}

/** What the list shows of the settings of a server and of its last start. */
function shownState(server: McpServer): string {
	const { display_name, transport, command, args, url, env_names, header_names } = server;
	const settings = [display_name, transport, command, args, url, env_names, header_names, server.request_timeout_secs];
	return JSON.stringify([...settings, server.last_error, server.auth_state]);
}

/**
 * `mcp.update` writes the change, then starts the server again: its error may come from that start alone.
 * Compares the list with the server as it was `before` the change.
 */
export function wasChangeSaved(before: McpServer, reason: string): boolean {
	const now = listedServer(before.name);
	return Boolean(now && (shownState(now) !== shownState(before) || now.last_error?.startsWith(reason)));
}

export function needsSignIn(server: McpServer): boolean {
	return server.auth_state === "awaiting_browser" || server.auth_state === "failed";
}

/** The row of this server says by itself why it does not run. */
export function tellsWhyStopped(server: McpServer | undefined): boolean {
	return Boolean(server && (server.last_error || needsSignIn(server)));
}

/** What the server said went wrong: the text of its error code alone is "internal error". */
export function failureReason(error: RpcError | undefined): string {
	return error?.serverMessage || error?.message || t("common:errors.unknown");
}

/** The technical name of a server, which starts the names of its tools. */
export function serverId(name: string): string {
	return name
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

export function serverLabel(server: McpServer): string {
	return server.display_name || server.name;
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
			argsHint: t("mcp:featured.filesystemHint"),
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
			envKeys: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
			envHint: t("mcp:featured.githubHint"),
		},
		{
			name: "linear",
			repo: "linear/linear",
			desc: t("mcp:featured.linearDesc"),
			transport: "sse",
			url: "https://mcp.linear.app/mcp",
			note: t("mcp:featured.linearHint"),
		},
	];
}
