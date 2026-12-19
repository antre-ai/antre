import type { VNode } from "preact";
import { Button } from "./components/ui/Button";
import { Notice } from "./components/ui/Notice";
import { t } from "./i18n";

/** Before the app, when the server did not say whether the user is signed in. */
export function UnreachableNotice({ onRetry }: { onRetry: () => void }): VNode {
	return (
		<Notice
			tone="error"
			title={t("login:unreachable")}
			actions={
				<Button size="sm" icon="refresh" onClick={onRetry}>
					{t("common:actions.retry")}
				</Button>
			}
		>
			{t("login:unreachableHint")}
		</Notice>
	);
}
