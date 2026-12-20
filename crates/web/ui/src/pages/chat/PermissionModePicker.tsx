// ── Permission mode, in the composer ────────────────────────
//
// Each session runs in one of five modes, enforced by the server on every
// tool call (see docs/src/permission-modes.md). A session that never chose
// one uses `tools.permission_mode`; older sessions that only turned
// `autoApprove` on count as auto.

import { MenuButton, type MenuSpec } from "../../components/ui/Menu";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t, useTranslation } from "../../i18n";
import { withReason } from "../../refusal";
import { activeSession, type Session } from "../../stores/session-store";
import type { PermissionMode } from "../../types/session";
import { showToast } from "../../ui";

const PERMISSION_MODES: PermissionMode[] = ["default", "accept_edits", "plan", "auto", "bypass"];

function effectiveMode(session: Pick<Session, "permissionMode" | "autoApprove">): PermissionMode {
	if (session.permissionMode) return session.permissionMode;
	if (session.autoApprove === true) return "auto";
	return gon.get("permission_mode_default") ?? "accept_edits";
}

async function setPermissionMode(sessionKey: string, mode: PermissionMode): Promise<boolean> {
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
			chip={mode === "bypass" ? "warn" : "default"}
			icon="shield"
			iconOnly={iconOnly}
			label={chatT("common:labels.nameAndValue", { name: chatT("permissions.label"), value: label })}
			getMenu={() => permissionMenu(session.key, mode)}
		>
			{label}
		</MenuButton>
	);
}
