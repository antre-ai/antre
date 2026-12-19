// ── Nodes page ──────────────────────────────────────────────

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { KeepFocus } from "../components/KeepFocus";
import { RichText } from "../components/RichText";
import { Badge, StatusDot } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Card, PageHeader } from "../components/ui/Card";
import { CodeBlock } from "../components/ui/CodeBlock";
import { classNames } from "../components/ui/class-names";
import { KeyValue, type KeyValueItem } from "../components/ui/KeyValue";
import { List, ListRow } from "../components/ui/List";
import { Notice } from "../components/ui/Notice";
import { Page, Section } from "../components/ui/Page";
import { Progress } from "../components/ui/Progress";
import { EmptyState, Loading } from "../components/ui/States";
import { type Tab, TabBar, TabPanel } from "../components/ui/Tabs";
import { confirmAction } from "../confirm";
import { onEvent } from "../events";
import { formatBytes, formatDate, formatDuration, formatNumber, formatPercent } from "../format";
import { localizedRpcErrorMessage, sendRpc } from "../helpers";
import { t } from "../i18n";
import { navigate } from "../router";
import { settingsPath } from "../routes";
import { showToast } from "../ui";
import {
	checkHint,
	checkLevel,
	checkMessage,
	checkTitle,
	type DoctorCheck,
	type SshFailure,
	sshFailureHint,
} from "./nodes/doctor-text";

// ── Types ────────────────────────────────────────────────────

interface NodeInfo {
	nodeId: string;
	displayName?: string;
	platform?: string;
	version?: string;
	remoteIp?: string;
	capabilities?: string[];
	telemetry?: TelemetryData;
}

interface TelemetryData {
	cpuCount?: number;
	cpuUsage?: number;
	memTotal?: number;
	memAvailable?: number;
	uptimeSecs?: number;
	services?: unknown[];
	stale?: boolean;
}

interface PendingPair {
	id: string;
	deviceId: string;
	displayName?: string;
	platform?: string;
	fingerprint?: string;
}

interface PairedDevice {
	deviceId: string;
	displayName?: string;
	platform?: string;
	publicKey?: string;
	fingerprint?: string;
	createdAt?: string;
}

interface PairingStatus {
	enabled: boolean;
}

interface ActiveRoute {
	label?: string;
	target?: string;
	target_id?: string;
	port?: number;
	host_pinned?: boolean;
}

interface DoctorSnapshot {
	exec_host?: string;
	active_route?: ActiveRoute;
	checks?: DoctorCheck[];
	paired_node_count?: number;
	managed_target_count?: number;
	pinned_target_count?: number;
	managed_key_count?: number;
	encrypted_key_count?: number;
}

type NodesTab = "connected" | "paired" | "pending";

interface DoctorTestResult extends SshFailure {
	route_label?: string;
	reachable: boolean;
	exit_code?: number;
	stderr?: string;
}

// ── Signals ─────────────────────────────────────────────────
/** What the server lists; `items` stays null until it has answered once. */
interface ServerList<Item> {
	items: Item[] | null;
	error: string;
}

const nodes = signal<ServerList<NodeInfo>>({ items: null, error: "" });
const pendingPairs = signal<ServerList<PendingPair>>({ items: null, error: "" });
const pairedDevices = signal<ServerList<PairedDevice>>({ items: null, error: "" });
const pairingEnabled = signal(false);
const pairingStatusLoading = signal(false);
const refreshing = signal(false);
const activeTab = signal<NodesTab>("connected");
const doctor = signal<DoctorSnapshot | null>(null);
const doctorLoading = signal(false);
const doctorError = signal("");
const doctorTest = signal<DoctorTestResult | null>(null);
const doctorTestLoading = signal(false);
/** What is under way with the host pin of the active route. */
const doctorPinTask = signal<"scan" | "clear" | null>(null);

// ── Helpers ─────────────────────────────────────────────────

function isSshTargetNode(node: NodeInfo): boolean {
	return node?.platform === "ssh" || String(node?.nodeId || "").startsWith("ssh:");
}

/** The name the user gave to a stored target, whose id is only a number, or its address. */
function sshTargetName(node: NodeInfo): string {
	const name = String(node.displayName || "")
		.replace(/^SSH:\s*/i, "")
		.trim();
	return name || String(node.nodeId || "").replace(/^ssh:/, "") || t("settings:nodes.configuredTarget");
}

function gatewayWsUrl(): string {
	const proto = location.protocol === "https:" ? "wss:" : "ws:";
	const host = location.hostname;
	const port = location.port;
	return `${proto}//${host}${port ? `:${port}` : ""}/ws`;
}

async function loadList<Item>(method: string, list: Signal<ServerList<Item>>): Promise<void> {
	const res = await sendRpc<Item[]>(method, {});
	list.value = res.ok
		? { items: res.payload || [], error: "" }
		: { items: list.value.items, error: localizedRpcErrorMessage(res.error) };
}

const refreshNodes = (): Promise<void> => loadList("node.list", nodes);
const refreshPendingPairs = (): Promise<void> => loadList("node.pair.list", pendingPairs);
const refreshPairedDevices = (): Promise<void> => loadList("device.pair.list", pairedDevices);

async function refreshPairingStatus(): Promise<void> {
	pairingStatusLoading.value = true;
	try {
		const res = await sendRpc<PairingStatus>("node.pairing.status", {});
		if (res?.ok) pairingEnabled.value = Boolean(res.payload?.enabled);
	} catch {
		/* ignore */
	} finally {
		pairingStatusLoading.value = false;
	}
}

async function refreshDoctor(): Promise<void> {
	doctorLoading.value = true;
	doctorError.value = "";
	try {
		const response = await fetch("/api/ssh/doctor");
		if (!response.ok) throw new Error(t("settings:nodes.loadStatusFailed"));
		doctor.value = await response.json();
	} catch (err) {
		doctorError.value = (err as Error).message || t("settings:nodes.loadStatusFailed");
	} finally {
		doctorLoading.value = false;
	}
}

async function testActiveSshRoute(): Promise<void> {
	doctorTestLoading.value = true;
	doctorError.value = "";
	try {
		const response = await fetch("/api/ssh/doctor/test-active", { method: "POST" });
		const data = await response.json();
		if (!response.ok) throw new Error(data?.error || t("settings:nodes.testRouteFailed"));
		doctorTest.value = data;
		showToast(
			data.reachable
				? t("settings:nodes.routeReachable")
				: sshFailureHint(data) || t("settings:nodes.routeCheckFailed"),
			data.reachable ? "success" : "error",
		);
	} catch (err) {
		doctorError.value = (err as Error).message || t("settings:nodes.testRouteFailed");
		showToast(doctorError.value, "error");
	} finally {
		doctorTestLoading.value = false;
	}
}

async function repairActiveRouteHostPin(): Promise<void> {
	const snapshot = doctor.value;
	const activeRoute = snapshot?.active_route || null;
	if (!activeRoute?.target_id) {
		showToast(t("settings:nodes.routeUnmanageable"), "error");
		return;
	}
	doctorPinTask.value = "scan";
	doctorError.value = "";
	try {
		const scanResponse = await fetch("/api/ssh/host-key/scan", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ target: activeRoute.target, port: activeRoute.port ?? null }),
		});
		const scanData = await scanResponse.json();
		if (!scanResponse.ok) throw new Error(scanData?.error || t("settings:nodes.scanFailed"));
		const pinResponse = await fetch(`/api/ssh/targets/${activeRoute.target_id}/pin`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ known_host: scanData.known_host }),
		});
		const pinData = await pinResponse.json();
		if (!pinResponse.ok) throw new Error(pinData?.error || t("settings:nodes.pinFailed"));
		await refreshDoctor();
		showToast(activeRoute.host_pinned ? t("settings:nodes.pinRefreshed") : t("settings:nodes.pinned"), "success");
	} catch (err) {
		doctorError.value = (err as Error).message || t("settings:nodes.repairFailed");
		showToast(doctorError.value, "error");
	} finally {
		doctorPinTask.value = null;
	}
}

async function clearActiveRouteHostPin(): Promise<void> {
	const snapshot = doctor.value;
	const activeRoute = snapshot?.active_route || null;
	if (!activeRoute?.target_id) {
		showToast(t("settings:nodes.routeUnmanageable"), "error");
		return;
	}
	doctorPinTask.value = "clear";
	doctorError.value = "";
	try {
		const response = await fetch(`/api/ssh/targets/${activeRoute.target_id}/pin`, { method: "DELETE" });
		const data = await response.json();
		if (!response.ok) throw new Error(data?.error || t("settings:nodes.clearFailed"));
		await refreshDoctor();
		showToast(t("settings:nodes.pinCleared"), "success");
	} catch (err) {
		doctorError.value = (err as Error).message || t("settings:nodes.clearFailed");
		showToast(doctorError.value, "error");
	} finally {
		doctorPinTask.value = null;
	}
}

async function refreshAll(): Promise<void> {
	refreshing.value = true;
	try {
		await Promise.all([
			refreshNodes(),
			refreshPendingPairs(),
			refreshPairedDevices(),
			refreshPairingStatus(),
			refreshDoctor(),
		]);
	} finally {
		refreshing.value = false;
	}
}

async function setPairingEnabled(enabled: boolean): Promise<void> {
	pairingStatusLoading.value = true;
	const method = enabled ? "node.pairing.enable" : "node.pairing.disable";
	try {
		const res = await sendRpc<PairingStatus>(method, {});
		if (res?.ok) {
			pairingEnabled.value = Boolean(res.payload?.enabled);
			showToast(pairingEnabled.value ? t("settings:nodes.pairingOn") : t("settings:nodes.pairingOff"), "success");
		} else {
			showToast(localizedRpcErrorMessage(res.error), "error");
		}
	} catch (err) {
		showToast(err instanceof Error ? err.message : t("settings:nodes.pairingFailed"), "error");
	} finally {
		pairingStatusLoading.value = false;
	}
}

async function approvePair(id: string): Promise<void> {
	const res = await sendRpc("node.pair.approve", { id });
	if (res?.ok) {
		showToast(t("settings:nodes.approved"), "success");
		await refreshAll();
	} else showToast(res?.error?.message || t("settings:nodes.approveFailed"), "error");
}

async function rejectPair(id: string): Promise<void> {
	const res = await sendRpc("node.pair.reject", { id });
	if (res?.ok) {
		showToast(t("settings:nodes.rejected"), "success");
		await refreshAll();
	} else showToast(res?.error?.message || t("settings:nodes.rejectFailed"), "error");
}

async function revokeDevice({ deviceId, displayName }: PairedDevice): Promise<void> {
	const ok = await confirmAction({
		title: t("settings:nodes.revokeConfirm", { name: displayName || deviceId }),
		text: t("settings:nodes.revokeConfirmText"),
		confirmLabel: t("settings:nodes.unpairAction"),
		tone: "danger",
	});
	if (!ok) return;
	const res = await sendRpc("device.token.revoke", { deviceId });
	if (res?.ok) {
		showToast(t("settings:nodes.revoked"), "success");
		await refreshAll();
	} else showToast(res?.error?.message || t("settings:nodes.revokeFailed"), "error");
}

// ── Components ──────────────────────────────────────────────

/** Share of a resource in use: the colour warns before it runs out. */
function UsageBar({ label, value, max }: { label: string; value: number; max: number }): VNode | null {
	if (max === 0) return null;
	const share = Math.min(1, Math.max(0, value / max));
	return (
		<Progress
			label={label}
			value={share * 100}
			detail={formatPercent(share)}
			tone={share > 0.8 ? "error" : share > 0.6 ? "warn" : "default"}
		/>
	);
}

function NodeTelemetry({ telemetry }: { telemetry: TelemetryData }): VNode {
	const { cpuCount, cpuUsage, memTotal, memAvailable, uptimeSecs, stale } = telemetry;
	const facts = [
		cpuCount != null && t("settings:nodes.cores", { count: cpuCount }),
		memTotal != null && t("settings:nodes.ram", { size: formatBytes(memTotal) }),
		uptimeSecs != null && t("settings:nodes.uptime", { value: formatDuration(uptimeSecs * 1000) }),
	].filter((fact): fact is string => !!fact);
	return (
		<div className="flex flex-col gap-2">
			{cpuUsage == null ? null : <UsageBar label="CPU" value={cpuUsage} max={100} />}
			{memTotal != null && memAvailable != null ? (
				<UsageBar label={t("settings:nodes.memory")} value={memTotal - memAvailable} max={memTotal} />
			) : null}
			{facts.length > 0 || stale ? (
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
					{facts.map((fact) => (
						<span key={fact}>{fact}</span>
					))}
					{stale ? (
						<Badge tone="warn" size="sm">
							{t("settings:nodes.stale")}
						</Badge>
					) : null}
				</div>
			) : null}
		</div>
	);
}

function ConnectNodeCard(): VNode {
	const addCommand = `antre node add --host ${gatewayWsUrl()}`;
	const enableCommand = `antre node pairing enable --host ${location.origin}`;
	const enabled = pairingEnabled.value;
	return (
		<Card
			title={t("settings:nodes.connectTitle")}
			meta={
				<span className="inline-flex items-center gap-2">
					<StatusDot tone={enabled ? "ok" : "warn"} />
					{enabled ? t("settings:nodes.pairingIsOn") : t("settings:nodes.pairingIsOff")}
				</span>
			}
			actions={
				<Button
					size="sm"
					variant={enabled ? "neutral" : "primary"}
					busy={pairingStatusLoading.value}
					onClick={() => setPairingEnabled(!enabled)}
				>
					{pairingStatusLoading.value
						? t("settings:nodes.updating")
						: enabled
							? t("settings:nodes.disablePairing")
							: t("settings:nodes.enablePairing")}
				</Button>
			}
		>
			<div className="flex flex-col gap-2 text-xs text-ink-muted">
				<p>{t("settings:nodes.connectAbout")}</p>
				<p>{enabled ? t("settings:nodes.runCommand") : t("settings:nodes.enableFirst")}</p>
			</div>
			{enabled ? null : <CodeBlock wrap label={t("settings:nodes.enableCommand")} text={enableCommand} />}
			<CodeBlock wrap label={t("settings:nodes.addCommand")} text={addCommand} />
			<p className="text-xs text-ink-muted">
				<RichText
					text={t("settings:nodes.replaceHost")}
					tags={{
						tab: (children, key) => (
							<Button
								key={key}
								variant="link"
								onClick={() => {
									activeTab.value = "pending";
								}}
							>
								{children}
							</Button>
						),
					}}
				/>
			</p>
		</Card>
	);
}

function HostPinActions({ pinned }: { pinned: boolean }): VNode {
	const task = doctorPinTask.value;
	return (
		<>
			<Button size="sm" busy={task === "scan"} disabled={task === "clear"} onClick={repairActiveRouteHostPin}>
				{task === "scan"
					? t("settings:nodes.scanning")
					: pinned
						? t("settings:nodes.refreshPin")
						: t("settings:nodes.pinRoute")}
			</Button>
			{pinned ? (
				<Button size="sm" busy={task === "clear"} disabled={task === "scan"} onClick={clearActiveRouteHostPin}>
					{task === "clear" ? t("settings:nodes.clearing") : t("settings:nodes.clearPin")}
				</Button>
			) : null}
		</>
	);
}

function DoctorActions(): VNode {
	const route = doctor.value?.exec_host === "ssh" ? doctor.value.active_route : undefined;
	return (
		<>
			{route ? (
				<Button size="sm" busy={doctorTestLoading.value} onClick={testActiveSshRoute}>
					{doctorTestLoading.value ? t("settings:ssh.testing") : t("settings:nodes.testRoute")}
				</Button>
			) : null}
			{route?.target_id ? <HostPinActions pinned={!!route.host_pinned} /> : null}
			<Button size="sm" onClick={() => navigate(settingsPath("ssh"))}>
				{t("settings:nodes.sshSettings")}
			</Button>
		</>
	);
}

function DoctorTestNotice({ result }: { result: DoctorTestResult }): VNode {
	const hint = sshFailureHint(result);
	// A toast has just said it aloud.
	return (
		<Notice
			tone={result.reachable ? "ok" : "error"}
			live="off"
			title={result.route_label || t("settings:nodes.activeRoute")}
		>
			<div className="flex flex-col gap-2">
				<div>
					{result.reachable ? t("settings:ssh.reachable") : t("settings:ssh.unreachable")}
					{result.exit_code == null ? "" : t("settings:nodes.exitCode", { code: result.exit_code })}
				</div>
				{hint ? <div>{t("settings:ssh.hint", { hint })}</div> : null}
				{result.stderr ? <CodeBlock wrap label={t("settings:nodes.testOutput")} text={result.stderr} /> : null}
			</div>
		</Notice>
	);
}

/** Who vouches for the machine at the end of the active route. */
function routeTrust(route: ActiveRoute): string {
	if (route.host_pinned) return t("settings:nodes.routePinned");
	return route.target_id ? t("settings:nodes.routeInherits") : t("settings:nodes.routeLegacy");
}

function execHostName(host: string): string {
	if (host === "local") return t("settings:nodes.local");
	return host === "ssh" ? t("settings:nav.items.ssh") : host;
}

function doctorFacts(snapshot: DoctorSnapshot): KeyValueItem[] {
	const count = (value: number | undefined, partKey?: string, part?: number): string => {
		const total = formatNumber(value ?? 0);
		return partKey && part ? `${total} · ${t(partKey, { count: part })}` : total;
	};
	return [
		{ label: t("settings:nodes.checks.title.execHost"), value: execHostName(snapshot.exec_host || "local") },
		{ label: t("settings:nodes.pairedNodes"), value: count(snapshot.paired_node_count) },
		{
			label: t("settings:nodes.managedTargets"),
			value: count(snapshot.managed_target_count, "settings:nodes.pinnedCount", snapshot.pinned_target_count),
		},
		{
			label: t("settings:nodes.managedKeys"),
			value: count(snapshot.managed_key_count, "settings:nodes.encryptedCount", snapshot.encrypted_key_count),
		},
	];
}

function DoctorCheckRow({ check }: { check: DoctorCheck }): VNode {
	const hint = checkHint(check);
	return (
		<ListRow
			title={<span>{checkTitle(check)}</span>}
			badges={
				<Badge tone={check.level} size="sm">
					{checkLevel(check)}
				</Badge>
			}
			meta={
				<>
					<div>{checkMessage(check)}</div>
					{hint ? <div>{t("settings:ssh.hint", { hint })}</div> : null}
				</>
			}
		/>
	);
}

/** How commands run now, in one sentence. */
function ExecRoute({ snapshot }: { snapshot: DoctorSnapshot }): VNode {
	const host = snapshot.exec_host || "local";
	const route = snapshot.active_route;
	if (route) {
		return (
			<>
				<RichText text={t("settings:nodes.execViaRoute", { host: execHostName(host), route: route.label })} />{" "}
				{routeTrust(route)}
			</>
		);
	}
	if (host === "local") return <>{t("settings:nodes.execLocal")}</>;
	return <RichText text={t("settings:nodes.execVia", { host: execHostName(host) })} />;
}

function RemoteExecStatus(): VNode {
	const snapshot = doctor.value;
	const checks = snapshot?.checks || [];
	return (
		<Card
			flush
			title={t("settings:nodes.statusTitle")}
			meta={snapshot ? <ExecRoute snapshot={snapshot} /> : undefined}
			actions={<DoctorActions />}
		>
			<div className={classNames("flex flex-col gap-4 p-4", checks.length > 0 && "border-b border-line")}>
				{snapshot ? <KeyValue items={doctorFacts(snapshot)} /> : null}
				{!snapshot && doctorLoading.value ? <Loading /> : null}
				{doctorError.value ? <Notice tone="error">{doctorError.value}</Notice> : null}
				{doctorTest.value ? <DoctorTestNotice result={doctorTest.value} /> : null}
			</div>
			{checks.length > 0 ? (
				<List label={t("settings:nodes.statusTitle")}>
					{checks.map((check) => (
						<DoctorCheckRow key={check.id} check={check} />
					))}
				</List>
			) : null}
		</Card>
	);
}

function SshTargetRow({ node }: { node: NodeInfo }): VNode {
	return (
		<ListRow
			leading="terminal"
			title={sshTargetName(node)}
			badges={
				<Badge tone="info" size="sm">
					{t("settings:nav.items.ssh")}
				</Badge>
			}
			meta={<div>{t("settings:nodes.sshTargetHint")}</div>}
		/>
	);
}

function ConnectedNodeRow({ node }: { node: NodeInfo }): VNode {
	return (
		<ListRow
			leading={<StatusDot tone="ok" label={t("common:status.connected")} />}
			title={node.displayName || node.nodeId}
			meta={
				<>
					<div>
						{[node.platform || t("settings:nodes.unknown"), node.version && `v${node.version}`, node.remoteIp]
							.filter(Boolean)
							.join(" · ")}
					</div>
					{node.capabilities?.length ? (
						<div>{t("settings:nodes.caps", { list: node.capabilities.join(", ") })}</div>
					) : null}
				</>
			}
		>
			{node.telemetry ? <NodeTelemetry telemetry={node.telemetry} /> : null}
		</ListRow>
	);
}

/** What a list shows instead of its rows: that it loads, why it could not, or that it is empty. */
function ListState<Item>({ list, empty }: { list: ServerList<Item>; empty: string }): VNode | null {
	if (list.error) {
		return (
			<Notice
				tone="error"
				title={t("settings:nodes.listFailed")}
				actions={
					<Button size="sm" icon="refresh" busy={refreshing.value} onClick={refreshAll}>
						{t("common:actions.retry")}
					</Button>
				}
			>
				{list.error}
			</Notice>
		);
	}
	if (!list.items) return <Loading block />;
	return list.items.length === 0 ? <EmptyState icon="server" title={empty} /> : null;
}

function ConnectedNodesList(): VNode {
	const items = nodes.value.items ?? [];
	const sshTargets = items.filter(isSshTargetNode);
	const connectedNodes = items.filter((node) => !isSshTargetNode(node));
	return (
		<>
			<ListState list={nodes.value} empty={t("settings:nodes.noNodes")} />
			{sshTargets.length > 0 ? (
				<Section title={t("settings:nodes.sshTargets")}>
					<List>
						{sshTargets.map((node) => (
							<SshTargetRow key={node.nodeId} node={node} />
						))}
					</List>
				</Section>
			) : null}
			{connectedNodes.length > 0 ? (
				<Section title={t("settings:nodes.connectedNodes")}>
					<List>
						{connectedNodes.map((node) => (
							<ConnectedNodeRow key={node.nodeId} node={node} />
						))}
					</List>
				</Section>
			) : null}
		</>
	);
}

function PairedDevicesList(): VNode {
	const items = pairedDevices.value.items ?? [];
	const state = <ListState list={pairedDevices.value} empty={t("settings:nodes.noPaired")} />;
	if (items.length === 0) return state;
	return (
		<>
			{state}
			<List label={t("settings:nodes.pairedDevices")}>
				{items.map((device) => (
					<ListRow
						key={device.deviceId}
						title={device.displayName || device.deviceId}
						badges={
							<Badge tone={device.publicKey ? "ok" : "warn"} size="sm">
								{device.publicKey ? t("settings:nodes.keyVerified") : t("settings:nodes.token")}
							</Badge>
						}
						meta={
							<>
								<div>
									{[
										device.platform || t("settings:nodes.unknown"),
										device.createdAt &&
											t("settings:nodes.pairedAt", { date: formatDate(device.createdAt) || device.createdAt }),
									]
										.filter(Boolean)
										.join(" · ")}
								</div>
								{device.fingerprint ? <div className="font-code">{device.fingerprint}</div> : null}
							</>
						}
						actions={
							<Button size="sm" variant="danger" onClick={() => revokeDevice(device)}>
								{t("settings:nodes.unpair")}
							</Button>
						}
					/>
				))}
			</List>
		</>
	);
}

function PendingPairsList(): VNode {
	const items = pendingPairs.value.items ?? [];
	const state = <ListState list={pendingPairs.value} empty={t("settings:nodes.noPending")} />;
	if (items.length === 0) return state;
	return (
		<>
			{state}
			<List label={t("settings:nodes.pending")}>
				{items.map((request) => (
					<ListRow
						key={request.id}
						title={request.displayName || request.deviceId}
						meta={
							<>
								<div>{request.platform || t("settings:nodes.unknown")}</div>
								{request.fingerprint ? <div className="font-code">{request.fingerprint}</div> : null}
							</>
						}
						actions={
							<>
								<Button size="sm" onClick={() => rejectPair(request.id)}>
									{t("settings:nodes.reject")}
								</Button>
								<Button size="sm" variant="primary" onClick={() => approvePair(request.id)}>
									{t("settings:devices.approve")}
								</Button>
							</>
						}
					/>
				))}
			</List>
		</>
	);
}

// ── Main component ──────────────────────────────────────────

function NodesPage(): VNode {
	useEffect(() => {
		refreshAll();
		const unsub = onEvent("presence", () => {
			refreshNodes();
		});
		const unsubPair = onEvent("node.pair.requested", () => {
			refreshPendingPairs();
		});
		const unsubResolved = onEvent("node.pair.resolved", () => {
			refreshAll();
		});
		const unsubDevice = onEvent("device.pair.resolved", () => {
			refreshAll();
		});
		const unsubTelemetry = onEvent("node.telemetry", (payload: unknown) => {
			const p = payload as Record<string, unknown>;
			if (!p?.nodeId) return;
			const mem = p.mem as Record<string, number> | undefined;
			const items = nodes.value.items?.map((node) => {
				if (node.nodeId !== p.nodeId) return node;
				return {
					...node,
					telemetry: {
						memTotal: mem?.total ?? node.telemetry?.memTotal,
						memAvailable: mem?.available ?? node.telemetry?.memAvailable,
						cpuCount: (p.cpuCount as number) ?? node.telemetry?.cpuCount,
						cpuUsage: (p.cpuUsage as number) ?? node.telemetry?.cpuUsage,
						uptimeSecs: (p.uptime as number) ?? node.telemetry?.uptimeSecs,
						services: (p.services as unknown[]) ?? node.telemetry?.services ?? [],
						stale: false,
					},
				};
			});
			if (items) nodes.value = { ...nodes.value, items };
		});
		return () => {
			unsub();
			unsubPair();
			unsubResolved();
			unsubDevice();
			unsubTelemetry();
		};
	}, []);

	const tabs: Tab<NodesTab>[] = [
		{ id: "connected", label: t("settings:nodes.connected"), count: nodes.value.items?.length || undefined },
		{ id: "paired", label: t("settings:nodes.pairedDevices"), count: pairedDevices.value.items?.length || undefined },
		{ id: "pending", label: t("settings:nodes.pending"), count: pendingPairs.value.items?.length || undefined },
	];
	const tab = activeTab.value;
	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("settings:nav.items.nodes")}
					subtitle={t("settings:nodes.intro")}
					actions={
						<Button size="sm" icon="refresh" busy={refreshing.value} onClick={refreshAll}>
							{refreshing.value ? t("settings:nodes.refreshing") : t("settings:nodes.refresh")}
						</Button>
					}
				/>
				<TabBar
					label={t("settings:nav.items.nodes")}
					idBase="nodes"
					tabs={tabs}
					active={tab}
					onChange={(id) => {
						activeTab.value = id;
					}}
				/>
				<TabPanel idBase="nodes" tab={tab} className="flex flex-col gap-6">
					{tab === "connected" ? (
						<>
							<KeepFocus className="flex flex-col gap-6">
								<ConnectedNodesList />
							</KeepFocus>
							<ConnectNodeCard />
						</>
					) : null}
					{tab === "paired" ? (
						<KeepFocus>
							<PairedDevicesList />
						</KeepFocus>
					) : null}
					{tab === "pending" ? (
						<KeepFocus>
							<PendingPairsList />
						</KeepFocus>
					) : null}
				</TabPanel>
				<RemoteExecStatus />
			</Page>
		</div>
	);
}

// ── Mount / unmount ─────────────────────────────────────────

let containerRef: HTMLElement | null = null;

export function initNodes(container: HTMLElement): void {
	containerRef = container;
	render(<NodesPage />, container);
}

export function teardownNodes(): void {
	if (containerRef) render(null, containerRef);
	containerRef = null;
}
