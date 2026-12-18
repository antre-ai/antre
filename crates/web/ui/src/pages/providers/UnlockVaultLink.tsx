// ── LLMs page: link to the vault's unlock form ───────────────

import type { VNode } from "preact";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { settingsPath } from "../../routes";

export function UnlockVaultLink(): VNode {
	return (
		<button
			type="button"
			className="border-0 bg-transparent p-0 text-xs text-lake underline cursor-pointer"
			onClick={() => navigate(settingsPath("vault"))}
		>
			{t("providers:accounts.unlockVault")}
		</button>
	);
}
