// ── Permission mode in the composer ─────────────────────────
//
// Each session runs in one of five modes, enforced by the server on every
// tool call (see docs/src/permission-modes.md). A session that never chose
// one uses `tools.permission_mode`; older sessions that only turned
// `autoApprove` on count as auto.

import { render } from "preact";
import { MenuButton, type MenuSpec } from "../../components/ContextMenu";
import * as gon from "../../gon";
import { sendRpc } from "../../helpers";
import { t, useTranslation } from "../../i18n";
import * as S from "../../state";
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
	if (!res?.ok) {
		showToast(res?.error?.message || t("chat:permissions.failed"), "error");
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

export function PermissionModePicker() {
	const { t: chatT } = useTranslation("chat");
	const session = activeSession.value;
	if (!session) return null;
	void session.dataVersion.value;
	const mode = effectiveMode(session);
	const label = chatT(`permissions.${mode}`);
	return (
		<MenuButton
			label={`${chatT("permissions.label")}: ${label}`}
			className={`model-combo-btn permission-mode-btn is-${mode.replace("_", "-")}`}
			getMenu={() => permissionMenu(session.key, mode)}
		>
			<span className="icon icon-sm icon-shield-check" aria-hidden="true" />
			<span>{label}</span>
			<span className="icon icon-sm icon-chevron-down model-combo-chevron" aria-hidden="true" />
		</MenuButton>
	);
}

export function mountPermissionModePicker(): void {
	const reasoning = S.$("reasoningCombo");
	if (!reasoning || S.$("permissionModeMount")) return;
	const mount = document.createElement("div");
	mount.id = "permissionModeMount";
	mount.className = "model-combo";
	reasoning.after(mount);
	render(<PermissionModePicker />, mount);
}
