// ── Permission mode in the composer ─────────────────────────
//
// "Ask" keeps the configured approval rules. "Auto" lets a fast model
// review each call that would ask, and only risky ones reach the user.

import { render } from "preact";
import { MenuButton, type MenuSpec } from "../../components/ContextMenu";
import { sendRpc } from "../../helpers";
import { t, useTranslation } from "../../i18n";
import * as S from "../../state";
import { activeSession } from "../../stores/session-store";
import { showToast } from "../../ui";

export async function setAutoApprove(sessionKey: string, enabled: boolean): Promise<boolean> {
	const res = await sendRpc("sessions.patch", { key: sessionKey, autoApprove: enabled ? true : null });
	if (!res?.ok) {
		showToast(res?.error?.message || t("chat:permissions.failed"), "error");
		return false;
	}
	const session = activeSession.value;
	if (session && session.key === sessionKey) {
		session.autoApprove = enabled || undefined;
		session.dataVersion.value++;
	}
	return true;
}

function permissionMenu(sessionKey: string, auto: boolean): MenuSpec {
	return {
		label: t("chat:permissions.label"),
		items: [
			{
				id: "ask",
				label: t("chat:permissions.ask"),
				description: t("chat:permissions.askHint"),
				checked: !auto,
				onSelect: () => {
					if (auto) void setAutoApprove(sessionKey, false);
				},
			},
			{
				id: "auto",
				label: t("chat:permissions.auto"),
				description: t("chat:permissions.autoHint"),
				checked: auto,
				onSelect: () => {
					if (!auto) void setAutoApprove(sessionKey, true);
				},
			},
		],
	};
}

export function PermissionModePicker() {
	const { t: chatT } = useTranslation("chat");
	const session = activeSession.value;
	if (!session) return null;
	void session.dataVersion.value;
	const auto = session.autoApprove === true;
	const label = auto ? chatT("permissions.auto") : chatT("permissions.ask");
	return (
		<MenuButton
			label={`${chatT("permissions.label")}: ${label}`}
			className={`model-combo-btn permission-mode-btn${auto ? " is-auto" : ""}`}
			getMenu={() => permissionMenu(session.key, auto)}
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
