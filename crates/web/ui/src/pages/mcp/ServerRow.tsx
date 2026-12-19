// One configured server: its state, what can be done with it and, opened, what it may do.

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { SettingsHint } from "../../components/SettingsHint";
import { Badge, type Tone } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { KeyValue } from "../../components/ui/KeyValue";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { EmptyState, Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import type { RpcResponse } from "../../types";
import { showToast } from "../../ui";
import { ApprovalPolicy, policyLabel } from "./ApprovalPolicy";
import { ServerEditForm, type ServerProblem } from "./ServerEditForm";
import {
	failureReason,
	isRemote,
	listedServer,
	type McpServer,
	type McpTool,
	needsSignIn,
	oauthCallbackUrl,
	refreshServers,
	remoteHeaderSummary,
	START_TIMEOUT_MS,
	serverLabel,
	serverToEdit,
	stdioEnvSummary,
	tellsWhyStopped,
	transportLabel,
} from "./servers";

/** The states of `McpManager::status_all` in `crates/mcp/src/manager.rs`. */
function StateBadge({ state }: { state: string }): VNode {
	const states: Record<string, { label: string; tone: Tone }> = {
		running: { label: t("mcp:state.running"), tone: "ok" },
		connecting: { label: t("mcp:state.connecting"), tone: "warn" },
		authenticating: { label: t("mcp:state.authenticating"), tone: "warn" },
		dead: { label: t("mcp:state.dead"), tone: "error" },
		stopped: { label: t("mcp:state.stopped"), tone: "neutral" },
	};
	const { label, tone } = states[state] ?? { label: state, tone: "neutral" as const };
	return (
		<Badge size="sm" dot tone={tone} data-testid="mcp-server-state">
			{label}
		</Badge>
	);
}

type ToolsAnswer = { tools: McpTool[] } | { error: string };

/** Read again each time the server starts: a stopped one has no tools to show. */
function ToolList({ server }: { server: McpServer }): VNode {
	const answer = useSignal<ToolsAnswer | null>(null);
	const running = server.state === "running";

	async function load(): Promise<void> {
		answer.value = null;
		const res = await sendRpc<McpTool[]>("mcp.tools", { name: server.name });
		answer.value = res.ok ? { tools: res.payload || [] } : { error: failureReason(res.error) };
	}

	useEffect(() => {
		if (running) void load();
	}, [running, server.tool_count]);

	if (!running) return <EmptyState compact title={t("mcp:toolsStopped")} />;
	if (!answer.value) return <Loading label={t("mcp:loadingTools")} />;
	if ("error" in answer.value) {
		return (
			<Notice
				tone="error"
				title={t("mcp:toolsFailed")}
				actions={
					<Button size="sm" onClick={load}>
						{t("common:actions.retry")}
					</Button>
				}
			>
				{answer.value.error}
			</Notice>
		);
	}
	const { tools } = answer.value;
	if (tools.length === 0) return <EmptyState compact title={t("mcp:noTools")} />;
	return (
		<div className="max-h-90 overflow-y-auto">
			<List label={t("mcp:toolCountLabel", { count: tools.length })}>
				{tools.map((tool) => (
					<ListRow
						key={tool.name}
						title={<span className="font-code">{tool.name}</span>}
						badges={tool.annotations?.readOnlyHint ? <Badge size="sm">{t("mcp:readOnly")}</Badge> : null}
						meta={tool.description}
					/>
				))}
			</List>
		</div>
	);
}

function ServerDetail({ server }: { server: McpServer }): VNode {
	const facts = isRemote(server.transport)
		? [
				{ label: t("mcp:serverUrlLabel"), value: server.url?.trim() || t("mcp:urlHidden"), mono: true },
				{ label: t("mcp:headersShort"), value: remoteHeaderSummary(server), mono: true },
			]
		: [
				{ label: t("mcp:commandLabel"), value: [server.command, ...(server.args || [])].join(" "), mono: true },
				{ label: t("mcp:envVars"), value: stdioEnvSummary(server), mono: true },
			];
	return (
		<>
			{server.managed ? (
				<Notice tone="neutral">
					<SettingsHint text={t("mcp:fromModHint")} section="mods" />
				</Notice>
			) : (
				<ApprovalPolicy
					serverName={server.name}
					trust={server.trust}
					alwaysAllow={server.always_allow || []}
					onSaved={(message, ok) => {
						showToast(message, ok ? "success" : "error");
						void refreshServers();
					}}
				/>
			)}
			<KeyValue items={facts} />
			<ToolList server={server} />
		</>
	);
}

interface ServerRowProps {
	server: McpServer;
	onRemoved: () => void;
}

export function ServerRow({ server, onRemoved }: ServerRowProps): VNode {
	const expanded = useSignal(false);
	const toggling = useSignal(false);
	const restarting = useSignal(false);
	const authing = useSignal(false);
	const removing = useSignal(false);
	const editing = useSignal(false);
	/** Why the last action on this server failed. */
	const problem = useSignal<ServerProblem | null>(null);
	const editButton = useRef<HTMLButtonElement>(null);
	const editForm = useRef<HTMLDivElement>(null);
	const name = serverLabel(server);
	const asked = serverToEdit.value === server.name;

	useEffect(() => {
		if (!asked) return;
		serverToEdit.value = null;
		editing.value = true;
		requestAnimationFrame(() => editForm.current?.querySelector("input")?.focus());
	}, [asked]);

	/** Reads the servers again, then keeps on the row why the action failed, unless the row `tells` it by itself. */
	async function settle(
		res: RpcResponse,
		title: string,
		tells?: (now: McpServer | undefined) => boolean,
	): Promise<void> {
		await refreshServers();
		if (res.ok) return;
		if (tells?.(listedServer(server.name))) showToast(t("mcp:notStarted", { name }), "error");
		else problem.value = { title, reason: failureReason(res.error) };
	}

	function openSignIn(url: unknown): void {
		if (typeof url === "string" && url) window.open(url, "_blank", "noopener,noreferrer");
	}

	async function toggleEnabled(): Promise<void> {
		toggling.value = true;
		problem.value = null;
		await (server.enabled ? disable() : enable());
		toggling.value = false;
	}

	async function disable(): Promise<void> {
		const res = await sendRpc("mcp.disable", { name: server.name });
		if (res.ok) showToast(t("mcp:serverDisabled", { name }), "success");
		await settle(res, t("mcp:notDisabled"));
	}

	async function enable(): Promise<void> {
		const params = { name: server.name, redirectUri: oauthCallbackUrl() };
		const res = await sendRpc<Record<string, unknown>>("mcp.enable", params, START_TIMEOUT_MS);
		if (res.ok && res.payload?.oauthPending) {
			showToast(t("mcp:oauthRequiredFor", { name }), "success");
			openSignIn(res.payload.authUrl);
		} else if (res.ok) showToast(t("mcp:serverEnabled", { name }), "success");
		// The answer already covers the sign-in: what is left is a sign-in that could not begin.
		await settle(res, t("mcp:notStarted", { name }), (now) => Boolean(now?.last_error));
	}

	async function restart(): Promise<void> {
		restarting.value = true;
		problem.value = null;
		const res = await sendRpc("mcp.restart", { name: server.name }, START_TIMEOUT_MS);
		if (res.ok) showToast(t("mcp:restarted", { name }), "success");
		await settle(res, t("mcp:notRestarted"), tellsWhyStopped);
		restarting.value = false;
	}

	async function signIn(): Promise<void> {
		authing.value = true;
		problem.value = null;
		const params = { name: server.name, redirectUri: oauthCallbackUrl() };
		const res = await sendRpc<Record<string, unknown>>("mcp.reauth", params);
		if (res.ok) {
			showToast(t("mcp:oauthStarted", { name }), "success");
			openSignIn(res.payload?.authUrl);
		}
		await settle(res, t("mcp:reauthFailed"));
		authing.value = false;
	}

	function closeEdit(): void {
		if (editForm.current?.contains(document.activeElement)) editButton.current?.focus();
		editing.value = false;
	}

	async function remove(): Promise<void> {
		const yes = await confirmAction({
			title: t("mcp:removeConfirm", { name }),
			text: t(isRemote(server.transport) ? "mcp:removeRemoteConfirmText" : "mcp:removeConfirmText"),
			confirmLabel: t("mcp:removeServer"),
			tone: "danger",
		});
		if (!yes) return;
		removing.value = true;
		problem.value = null;
		const res = await sendRpc("mcp.remove", { name: server.name });
		removing.value = false;
		if (res.ok) showToast(t("mcp:removed", { name }), "success");
		await settle(res, t("mcp:notRemoved"));
		if (res.ok) onRemoved();
	}

	const state = server.state || "stopped";
	const asksSignIn = needsSignIn(server);
	const notStarted = server.enabled && !asksSignIn && state === "stopped" ? server.last_error : undefined;
	const modOnly = server.managed ? t("mcp:fromModOnly") : undefined;
	const facts = [
		name === server.name ? "" : server.name,
		transportLabel(server.transport),
		state === "stopped" ? "" : t("mcp:toolCountLabel", { count: server.tool_count ?? 0 }),
		server.managed ? "" : policyLabel(server.trust),
	];

	return (
		<ListRow
			title={name}
			badges={
				<>
					{notStarted ? (
						<Badge size="sm" dot tone="error">
							{t("mcp:didNotStart")}
						</Badge>
					) : (
						<StateBadge state={state} />
					)}
					{asksSignIn ? (
						<Badge size="sm" tone={server.auth_state === "failed" ? "error" : "warn"}>
							{server.auth_state === "failed" ? t("mcp:authFailed") : t("mcp:oauthRequired")}
						</Badge>
					) : null}
					{server.managed ? <Badge size="sm">{t("mcp:fromMod")}</Badge> : null}
				</>
			}
			meta={facts.filter(Boolean).join(" · ")}
			onSelect={() => {
				expanded.value = !expanded.value;
			}}
			expanded={expanded.value}
			actions={
				<>
					<Button size="sm" busy={toggling.value} onClick={toggleEnabled}>
						{server.enabled ? t("common:actions.disable") : t("common:actions.enable")}
					</Button>
					<IconButton
						ref={editButton}
						icon="edit"
						label={t("mcp:edit")}
						disabledReason={modOnly}
						expanded={editing.value}
						onClick={() => (editing.value ? closeEdit() : (editing.value = true))}
					/>
					<IconButton
						icon="refresh"
						label={t("mcp:restart")}
						disabledReason={server.enabled ? undefined : t("mcp:enableFirst")}
						busy={restarting.value}
						onClick={restart}
					/>
					<IconButton
						icon="trash"
						tone="danger"
						label={t("mcp:removeServer")}
						disabledReason={modOnly}
						busy={removing.value}
						onClick={remove}
					/>
				</>
			}
		>
			{notStarted || asksSignIn || problem.value || editing.value || expanded.value ? (
				<div className="flex flex-col gap-4 py-1">
					{notStarted ? (
						<Notice
							tone="error"
							live="off"
							title={t("mcp:didNotStartTitle")}
							actions={
								<Button size="sm" busy={restarting.value} onClick={restart}>
									{t("common:actions.retry")}
								</Button>
							}
						>
							<span className="font-code break-words">{notStarted}</span>
						</Notice>
					) : null}
					{asksSignIn ? (
						<Notice
							tone={server.auth_state === "failed" ? "error" : "warn"}
							live="off"
							details={server.last_error}
							actions={
								<Button size="sm" busy={authing.value} onClick={signIn}>
									{t("mcp:reauth")}
								</Button>
							}
						>
							{server.auth_state === "failed" ? t("mcp:signInAgain") : t("mcp:signInNeeded")}
						</Notice>
					) : null}
					{problem.value ? (
						<Notice
							tone="error"
							title={problem.value.title}
							onDismiss={() => {
								problem.value = null;
							}}
						>
							{problem.value.reason}
						</Notice>
					) : null}
					{editing.value ? (
						<div ref={editForm}>
							<ServerEditForm
								server={server}
								onClose={closeEdit}
								onProblem={(found) => {
									problem.value = found;
								}}
							/>
						</div>
					) : null}
					{expanded.value ? <ServerDetail server={server} /> : null}
				</div>
			) : null}
		</ListRow>
	);
}
