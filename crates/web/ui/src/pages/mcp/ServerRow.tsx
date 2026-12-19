// One configured server: its state, what can be done with it and, opened, what it may do.

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useRef } from "preact/hooks";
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
import { showToast } from "../../ui";
import { ApprovalPolicy, policyLabel } from "./ApprovalPolicy";
import { ServerEditForm } from "./ServerEditForm";
import {
	failureReason,
	isRemote,
	type McpServer,
	type McpTool,
	oauthCallbackUrl,
	refreshServers,
	remoteHeaderSummary,
	showStartFailure,
	stdioEnvSummary,
	transportLabel,
} from "./servers";

/** The states of `McpManager::status_all` in `crates/mcp/src/manager.rs`. */
function StateBadge({ state }: { state: string | undefined }): VNode {
	const states: Record<string, { label: string; tone: Tone }> = {
		running: { label: t("mcp:state.running"), tone: "ok" },
		connecting: { label: t("mcp:state.connecting"), tone: "warn" },
		authenticating: { label: t("mcp:state.authenticating"), tone: "warn" },
		dead: { label: t("mcp:state.dead"), tone: "error" },
		stopped: { label: t("mcp:state.stopped"), tone: "neutral" },
	};
	const { label, tone } = states[state || "stopped"] ?? { label: state, tone: "neutral" as const };
	return (
		<Badge size="sm" dot tone={tone} data-testid="mcp-server-state">
			{label}
		</Badge>
	);
}

function ToolList({ tools }: { tools: McpTool[] | null }): VNode {
	if (!tools) return <Loading label={t("mcp:loadingTools")} />;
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

function ServerDetail({ server, tools }: { server: McpServer; tools: McpTool[] | null }): VNode {
	const facts = isRemote(server.transport)
		? [
				{ label: t("mcp:serverUrlLabel"), value: server.url?.trim() || t("mcp:hidden"), mono: true },
				{ label: t("mcp:headersShort"), value: remoteHeaderSummary(server), mono: true },
			]
		: [
				{ label: t("mcp:commandLabel"), value: [server.command, ...(server.args || [])].join(" "), mono: true },
				{ label: t("mcp:envVars"), value: stdioEnvSummary(server), mono: true },
			];
	return (
		<>
			<ApprovalPolicy
				serverName={server.name}
				trust={server.trust}
				alwaysAllow={server.always_allow || []}
				onSaved={(message, ok) => {
					showToast(message, ok ? "success" : "error");
					void refreshServers();
				}}
			/>
			<KeyValue items={facts} />
			<ToolList tools={tools} />
		</>
	);
}

interface ServerRowProps {
	server: McpServer;
	onRemoved: () => void;
}

export function ServerRow({ server, onRemoved }: ServerRowProps): VNode {
	const expanded = useSignal(false);
	const tools = useSignal<McpTool[] | null>(null);
	const toggling = useSignal(false);
	const restarting = useSignal(false);
	const authing = useSignal(false);
	const editing = useSignal(false);
	const editButton = useRef<HTMLButtonElement>(null);
	const editForm = useRef<HTMLDivElement>(null);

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
			const answer = res.payload as Record<string, unknown>;
			if (answer?.oauthPending) {
				showToast(t("mcp:oauthRequiredFor", { name: server.name }), "success");
				if (answer?.authUrl) window.open(answer.authUrl as string, "_blank", "noopener,noreferrer");
			} else
				showToast(t(server.enabled ? "mcp:serverDisabled" : "mcp:serverEnabled", { name: server.name }), "success");
		}
		await refreshServers();
		if (!res?.ok) showStartFailure(server.name, t("mcp:failedGeneric", { error: failureReason(res?.error) }));
		toggling.value = false;
	}

	async function restart(): Promise<void> {
		restarting.value = true;
		const res = await sendRpc("mcp.restart", { name: server.name });
		await refreshServers();
		if (res?.ok) showToast(t("mcp:restarted", { name: server.name }), "success");
		else showStartFailure(server.name, t("mcp:failedGeneric", { error: failureReason(res?.error) }));
		restarting.value = false;
	}

	async function reauth(): Promise<void> {
		authing.value = true;
		const res = await sendRpc("mcp.reauth", { name: server.name, redirectUri: oauthCallbackUrl() });
		if (res?.ok) {
			const answer = res.payload as Record<string, unknown>;
			showToast(t("mcp:oauthStarted", { name: server.name }), "success");
			if (answer?.authUrl) window.open(answer.authUrl as string, "_blank", "noopener,noreferrer");
		} else showToast(t("mcp:reauthFailed", { error: res?.error?.message || t("common:errors.unknown") }), "error");
		await refreshServers();
		authing.value = false;
	}

	function closeEdit(): void {
		if (editForm.current?.contains(document.activeElement)) editButton.current?.focus();
		editing.value = false;
	}

	async function remove(): Promise<void> {
		const yes = await confirmAction({
			title: t("mcp:removeConfirm", { name: server.name }),
			text: t("mcp:removeConfirmText", { name: server.name }),
			confirmLabel: t("common:actions.remove"),
			tone: "danger",
		});
		if (!yes) return;
		await sendRpc("mcp.remove", { name: server.name });
		showToast(t("mcp:removed", { name: server.name }), "success");
		await refreshServers();
		onRemoved();
	}

	const needsReauth = server.auth_state === "awaiting_browser" || server.auth_state === "failed";
	const notStarted =
		server.enabled && !needsReauth && (server.state || "stopped") === "stopped" ? server.last_error : undefined;
	const displayName = server.display_name || server.name;
	const facts = [
		displayName === server.name ? "" : server.name,
		transportLabel(server.transport),
		t("mcp:toolCountLabel", { count: server.tool_count ?? 0 }),
		policyLabel(server.trust),
	];

	return (
		<ListRow
			title={displayName}
			badges={
				<>
					{notStarted ? (
						<Badge size="sm" dot tone="error">
							{t("mcp:didNotStart")}
						</Badge>
					) : (
						<StateBadge state={server.state} />
					)}
					{needsReauth ? (
						<Badge size="sm" tone="error">
							{server.auth_state === "failed" ? t("mcp:authFailed") : t("mcp:oauthRequired")}
						</Badge>
					) : null}
				</>
			}
			meta={facts.filter(Boolean).join(" · ")}
			onSelect={toggleTools}
			expanded={expanded.value}
			actions={
				<>
					<Button size="sm" busy={toggling.value} onClick={toggleEnabled}>
						{server.enabled ? t("common:actions.disable") : t("common:actions.enable")}
					</Button>
					{needsReauth ? (
						<Button size="sm" variant="primary" busy={authing.value} onClick={reauth}>
							{t("mcp:reauth")}
						</Button>
					) : null}
					<IconButton
						ref={editButton}
						icon="edit"
						label={t("mcp:edit")}
						expanded={editing.value}
						onClick={() => (editing.value ? closeEdit() : (editing.value = true))}
					/>
					<IconButton
						icon="refresh"
						label={t("mcp:restart")}
						disabled={!server.enabled}
						busy={restarting.value}
						onClick={restart}
					/>
					<IconButton icon="trash" tone="danger" label={t("common:actions.remove")} onClick={remove} />
				</>
			}
		>
			{notStarted || editing.value || expanded.value ? (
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
					{editing.value ? (
						<div ref={editForm}>
							<ServerEditForm server={server} onClose={closeEdit} />
						</div>
					) : null}
					{expanded.value ? <ServerDetail server={server} tools={tools.value} /> : null}
				</div>
			) : null}
		</ListRow>
	);
}
