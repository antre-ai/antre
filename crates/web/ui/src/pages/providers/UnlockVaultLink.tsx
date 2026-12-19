import type { VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { settingsPath } from "../../routes";

/** Leads to the form that unlocks the vault. */
export function UnlockVaultLink(): VNode {
	return (
		<Button variant="link" size="sm" onClick={() => navigate(settingsPath("vault"))}>
			{t("providers:accounts.unlockVault")}
		</Button>
	);
}
