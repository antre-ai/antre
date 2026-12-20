// ── Permission mode in the session header ───────────────────
//
// Each session runs in one of five modes, enforced by the server on every
// tool call (see docs/src/permission-modes.md). A session that never chose
// one uses `tools.permission_mode`; older sessions that only turned
// `autoApprove` on count as auto.

import { MenuButton, type MenuItem, type MenuSpec, openContextMenu } from "../../components/ui/Menu";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t, useTranslation } from "../../i18n";
import { withReason } from "../../refusal";
import { activeSession, type Session } from "../../stores/session-store";
import type { PermissionMode } from "../../types/session";
import { showToast } from "../../ui";

export const PERMISSION_MODES: PermissionMode[] = ["default", "accept_edits", "plan", "auto", "bypass"];

export function effectiveMode(session: Pick<Session, "permissionMode" | "autoApprove">): PermissionMode {
	if (session.permissionMode) return session.permissionMode;
	if (session.autoApprove === true) return "auto";
	return gon.get("permission_mode_default") ?? "accept_edits";
}

export async function setPermissionMode(sessionKey: string, mode: PermissionMode): Promise<boolean> {
	const res = await sendRpc("sessions.patch", { key: sessionKey, permissionMode: mode });
	if (!res.ok) {
		showToast(withReason(t("chat:permissions.failed"), res.error), "error");
		return false;
	}
	const session = activeSession.value;
	if (session && session.key === sessionKey) {
		session.permissionMode = mode;
		session.autoApprove = undefined;
		session.dataVersion.value++;
	}
	return true;
}

function permissionMenu(sessionKey: string, current: PermissionMode): MenuSpec {
	return {
		label: t("chat:permissions.label"),
		items: PERMISSION_MODES.map((mode) => ({
			id: mode,
			label: t(`chat:permissions.${mode}`),
			description: t(`chat:permissions.${mode}Hint`),
			checked: mode === current,
			onSelect: () => {
				if (mode !== current) void setPermissionMode(sessionKey, mode);
			},
		})),
	};
}

/** A mode that lowers a protection warns in the header, however little room there is. */
export function warnsOfMode(): boolean {
	const session = activeSession.value;
	void session?.dataVersion.value;
	return !!session && effectiveMode(session) === "bypass";
}

/** The same choice in the menu of the session, where the header has no room. */
export function permissionMenuItem(): MenuItem | null {
	const session = activeSession.value;
	if (!session) return null;
	const mode = effectiveMode(session);
	return {
		id: "permissions",
		label: t("chat:permissions.label"),
		description: t(`chat:permissions.${mode}`),
		icon: "shield",
		onSelect: () => openContextMenu(permissionMenu(session.key, mode), document.activeElement as HTMLElement),
	};
}

interface PermissionModePickerProps {
	/** Where there is no room for the name of the mode. */
	iconOnly?: boolean;
}

export function PermissionModePicker({ iconOnly }: PermissionModePickerProps) {
	const { t: chatT } = useTranslation("chat");
	const session = activeSession.value;
	if (!session) return null;
	void session.dataVersion.value;
	const mode = effectiveMode(session);
	const label = chatT(`permissions.${mode}`);
	return (
		<MenuButton
			chip={warnsOfMode() ? "warn" : "default"}
			icon="shield"
			iconOnly={iconOnly}
			label={chatT("common:labels.nameAndValue", { name: chatT("permissions.label"), value: label })}
			getMenu={() => permissionMenu(session.key, mode)}
		>
			{label}
		</MenuButton>
	);
}
