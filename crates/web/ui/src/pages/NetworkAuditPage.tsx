// ── Network Audit page (Preact toolbar + imperative entry area) ──

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { Combobox } from "../components/ui/Combobox";
import { formatBytes, formatDuration, formatLogTime } from "../format";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import * as S from "../state";
import { drawLine, FilterBox, FilterInput, LinesPage, type LineTone, useLines } from "./logs/lines";

interface AuditEntry {
	timestamp: string;
	protocol: string;
	action: string;
	domain: string;
	port: number;
	method?: string;
	url?: string;
	bytes_sent: number;
	bytes_received: number;
	duration_ms: number;
	error?: string;
}

const PROTOCOLS: Record<string, string> = { http_connect: "CONNECT", http_forward: "HTTP" };

const ACTION_TONES: Record<string, LineTone> = {
	allowed: "ok",
	approved_by_user: "info",
	denied: "error",
	timeout: "warn",
};

function actionNames(): Record<string, string> {
	return {
		allowed: t("chat:allowed"),
		denied: t("chat:denied"),
		approved_by_user: t("settings:networkAudit.approved"),
		timeout: t("settings:networkAudit.timeout"),
	};
}

const domainFilter = signal("");
const protocolFilter = signal("");
const actionFilter = signal("");

function drawEntry(entry: AuditEntry): HTMLElement {
	const details = [
		entry.method,
		entry.url,
		`${formatBytes(entry.bytes_sent)}\u2191`,
		`${formatBytes(entry.bytes_received)}\u2193`,
		formatDuration(entry.duration_ms),
		entry.error && t("settings:networkAudit.failed", { error: entry.error }),
	];
	const tone = ACTION_TONES[entry.action];
	return drawLine(
		[
			{ part: "ts", text: formatLogTime(entry.timestamp) },
			{ part: "level", text: PROTOCOLS[entry.protocol] ?? "HTTP", tone: "accent" },
			{ part: "action", text: actionNames()[entry.action] ?? entry.action, tone },
			{ part: "target", text: `${entry.domain}:${entry.port}` },
			{ part: "msg", text: details.filter(Boolean).join("  ") },
		],
		tone === "error" || tone === "warn" ? tone : undefined,
	);
}

function matchesFilter(entry: AuditEntry): boolean {
	const domain = domainFilter.value.trim().toLowerCase();
	if (domain && !entry.domain.toLowerCase().includes(domain)) return false;
	if (protocolFilter.value && entry.protocol !== protocolFilter.value) return false;
	return !actionFilter.value || entry.action === actionFilter.value;
}

async function listEntries(): Promise<AuditEntry[] | null> {
	const res = await sendRpc<{ entries?: AuditEntry[] }>("network.audit.list", {
		domain: domainFilter.value.trim() || undefined,
		protocol: protocolFilter.value || undefined,
		action: actionFilter.value || undefined,
		limit: 500,
	});
	return res?.ok ? (res.payload?.entries ?? []) : null;
}

function asOptions(names: Record<string, string>): { value: string; label: string }[] {
	return Object.entries(names).map(([value, label]) => ({ value, label }));
}

function Filters(): VNode {
	return (
		<>
			<FilterInput label={t("settings:networkAudit.filterDomain")} filter={domainFilter} wide />
			<FilterBox phone="list">
				<Combobox
					aria-label={t("settings:networkAudit.protocol")}
					options={asOptions(PROTOCOLS)}
					value={protocolFilter.value}
					onChange={(protocol: string) => {
						protocolFilter.value = protocol;
					}}
					emptyLabel={t("settings:networkAudit.allProtocols")}
				/>
			</FilterBox>
			<FilterBox phone="list">
				<Combobox
					aria-label={t("settings:networkAudit.action")}
					options={asOptions(actionNames())}
					value={actionFilter.value}
					onChange={(action: string) => {
						actionFilter.value = action;
					}}
					emptyLabel={t("settings:networkAudit.allActions")}
				/>
			</FilterBox>
		</>
	);
}

function clearFilters(): void {
	domainFilter.value = "";
	protocolFilter.value = "";
	actionFilter.value = "";
}

function NetworkAuditPage(): VNode {
	const lines = useLines(drawEntry);
	const filtered = !!(domainFilter.value.trim() || protocolFilter.value || actionFilter.value);

	useEffect(() => {
		S.setNetworkAuditEventHandler((event: unknown) => {
			const entry = event as AuditEntry;
			if (matchesFilter(entry)) lines.receive(entry);
		});
		return () => S.setNetworkAuditEventHandler(null);
	}, []);

	useEffect(() => {
		lines.reload(listEntries);
	}, [domainFilter.value, protocolFilter.value, actionFilter.value]);

	return (
		<LinesPage
			title={t("settings:nav.items.network-audit")}
			lines={lines}
			areaId="networkAuditArea"
			about={t("settings:networkAudit.about")}
			onClearFilters={filtered ? clearFilters : undefined}
			onRetry={() => lines.reload(listEntries)}
			filters={<Filters />}
		/>
	);
}

let _container: HTMLElement | null = null;

export function initNetworkAudit(container: HTMLElement): void {
	_container = container;
	clearFilters();
	render(<NetworkAuditPage />, container);
}

export function teardownNetworkAudit(): void {
	S.setNetworkAuditEventHandler(null);
	if (_container) render(null, _container);
	_container = null;
}
