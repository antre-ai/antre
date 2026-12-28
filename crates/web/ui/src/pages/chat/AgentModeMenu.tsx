// ── Where the agent works and when it asks, in the composer ─
//
// One chip for the place (sandbox or this machine), the network of the
// sandbox and the permission mode. The server enforces the mode on every tool
// call (docs/src/permission-modes.md); in a sandbox, "default" only asks for
// edits that reach the host.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RadioGroup } from "../../components/ui/Checkbox";
import { ChipButton } from "../../components/ui/Chip";
import { Popover } from "../../components/ui/Popover";
import { Segmented } from "../../components/ui/Segmented";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t, useTranslation } from "../../i18n";
import { withReason } from "../../refusal";
import { refreshAvailableBackends, sandboxEnabled, sandboxRuntimeAvailable, setSandbox } from "../../sandbox";
import { activeSession, type Session } from "../../stores/session-store";
import type { PermissionMode, SandboxNetwork } from "../../types/session";
import { showToast } from "../../ui";

type Place = "sandbox" | "host";

const LEVELS: PermissionMode[] = ["plan", "default", "auto", "bypass"];
const NETWORKS: SandboxNetwork[] = ["blocked", "trusted", "bypass"];
/** The level a session had in its sandbox, given back when it returns there. */
const SANDBOX_LEVEL_KEY = "antre-sandbox-level:";

export function effectiveMode(session: Pick<Session, "permissionMode" | "autoApprove">): PermissionMode {
	if (session.permissionMode) return session.permissionMode;
	if (session.autoApprove === true) return "auto";
	return gon.get("permission_mode_default") ?? "default";
}

function effectiveNetwork(session: Pick<Session, "sandboxNetwork">): SandboxNetwork {
	return session.sandboxNetwork ?? gon.get("sandbox")?.network ?? "trusted";
}

const isSandboxed = (): boolean => sandboxRuntimeAvailable() && sandboxEnabled.value;

async function patchSession(sessionKey: string, change: Record<string, unknown>): Promise<boolean> {
	const res = await sendRpc("sessions.patch", { key: sessionKey, ...change });
	if (!res.ok) {
		showToast(withReason(t("chat:permissions.failed"), res.error), "error");
		return false;
	}
	return true;
}

async function setLevel(sessionKey: string, mode: PermissionMode): Promise<void> {
	if (!(await patchSession(sessionKey, { permissionMode: mode }))) return;
	const session = activeSession.value;
	if (session && session.key === sessionKey) {
		session.permissionMode = mode;
		session.autoApprove = undefined;
		session.dataVersion.value++;
	}
}

async function setNetwork(sessionKey: string, network: SandboxNetwork): Promise<void> {
	const own = network === gon.get("sandbox")?.network ? null : network;
	if (!(await patchSession(sessionKey, { sandboxNetwork: own }))) return;
	const session = activeSession.value;
	if (session && session.key === sessionKey) {
		session.sandboxNetwork = own;
		session.dataVersion.value++;
	}
}

/** The machine starts at "ask"; the sandbox gets back the level it had. */
async function setPlace(sessionKey: string, place: Place, level: PermissionMode): Promise<void> {
	if (place === "host") {
		localStorage.setItem(SANDBOX_LEVEL_KEY + sessionKey, level);
		await setSandbox(false);
		if (!isSandboxed() && level !== "default") await setLevel(sessionKey, "default");
		return;
	}
	await setSandbox(true);
	const kept = localStorage.getItem(SANDBOX_LEVEL_KEY + sessionKey) as PermissionMode | null;
	localStorage.removeItem(SANDBOX_LEVEL_KEY + sessionKey);
	if (isSandboxed() && kept && LEVELS.includes(kept) && kept !== level) await setLevel(sessionKey, kept);
}

function networkHint(network: SandboxNetwork): string {
	if (network === "trusted" && !gon.get("sandbox")?.trusted_list) return t("chat:agentMode.network.trustedNoListHint");
	return t(`chat:agentMode.network.${network}Hint`);
}

interface PanelProps {
	session: Session;
	place: Place;
	level: PermissionMode;
	network: SandboxNetwork;
}

/** The description of a level, which names the sites when the sandbox asks for them. */
function levelHint(place: Place, network: SandboxNetwork, level: PermissionMode): string {
	const asksForSites = place === "sandbox" && network === "trusted" && !!gon.get("sandbox")?.trusted_list;
	if (asksForSites && level !== "plan") return t(`chat:agentMode.sandboxSiteLevels.${level}`);
	return t(`chat:agentMode.${place}Levels.${level}`);
}

function AgentModePanel({ session, place, level, network }: PanelProps): VNode {
	const { t: chatT } = useTranslation("chat");
	const sandboxInfo = gon.get("sandbox");
	return (
		<div className="flex w-[22rem] max-w-full flex-col gap-3 p-3">
			<Segmented<Place>
				label={chatT("agentMode.where")}
				value={place}
				onChange={(next) => void setPlace(session.key, next, level)}
				activation="manual"
				options={[
					{
						value: "sandbox",
						label: chatT("agentMode.sandbox"),
						icon: "lock",
						disabledReason: sandboxRuntimeAvailable() ? undefined : chatT("sandboxDisabledHint"),
					},
					{ value: "host", label: chatT("agentMode.host"), icon: "lock-open" },
				]}
			/>
			<p className="text-ink-muted text-sm">{chatT(`agentMode.${place}Hint`)}</p>
			{place === "sandbox" ? (
				<>
					<Segmented<SandboxNetwork>
						label={chatT("agentMode.network.label")}
						size="sm"
						value={network}
						onChange={(next) => void setNetwork(session.key, next)}
						activation="manual"
						options={NETWORKS.map((value) => ({
							value,
							label: chatT(`agentMode.network.${value}`),
							disabledReason:
								value === "trusted" && !sandboxInfo?.network_proxy
									? chatT("agentMode.network.trustedUnavailable")
									: undefined,
						}))}
					/>
					<p className="text-ink-muted text-sm">{networkHint(network)}</p>
				</>
			) : null}
			<RadioGroup<PermissionMode>
				label={chatT("agentMode.when")}
				value={level}
				onChange={(next) => void setLevel(session.key, next)}
				options={LEVELS.map((value) => ({
					value,
					label: chatT(`agentMode.levels.${value}`),
					hint: levelHint(place, network, value),
				}))}
				hint={place === "host" ? chatT("agentMode.hostResets") : undefined}
			/>
		</div>
	);
}

interface AgentModeMenuProps {
	/** Where there is no room for the text of the chip. */
	iconOnly?: boolean;
}

export function AgentModeMenu({ iconOnly }: AgentModeMenuProps): VNode | null {
	const { t: chatT } = useTranslation("chat");
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);
	useEffect(refreshAvailableBackends, []);
	const session = activeSession.value;
	if (!session) return null;
	void session.dataVersion.value;
	const place: Place = isSandboxed() ? "sandbox" : "host";
	const level = effectiveMode(session);
	const network = effectiveNetwork(session);
	const text = chatT("agentMode.chip", {
		place: chatT(place === "sandbox" ? "agentMode.sandboxShort" : "agentMode.hostShort"),
		level: chatT(`agentMode.levels.${level}`),
	});
	const look = place === "host" ? (level === "bypass" ? "warn" : "caution") : "default";
	return (
		<>
			<ChipButton
				id="agentModeChip"
				icon={place === "sandbox" ? "lock" : "lock-open"}
				look={look}
				popup="dialog"
				expanded={!!anchor}
				iconOnly={iconOnly}
				label={chatT("common:labels.nameAndValue", { name: chatT("agentMode.label"), value: text })}
				onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
			>
				{text}
			</ChipButton>
			{anchor ? (
				<Popover anchor={anchor} role="dialog" label={chatT("agentMode.label")} onClose={() => setAnchor(null)}>
					{() => <AgentModePanel session={session} place={place} level={level} network={network} />}
				</Popover>
			) : null}
		</>
	);
}
