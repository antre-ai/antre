import type { VNode } from "preact";
import { useEffect } from "preact/hooks";
import { Button } from "./components/ui/Button";
import { Notice } from "./components/ui/Notice";
import { t } from "./i18n";
import { takeLostFocus } from "./next-focus";

const RETRY_ID = "retry-connection";

/** The notice is gone while it tries again: when it comes back, so does the focus. */
let retried = false;

/** Before the app, when the server did not say whether the user is signed in. */
export function UnreachableNotice({ onRetry }: { onRetry: () => void }): VNode {
	useEffect(() => {
		if (retried) takeLostFocus(document.getElementById(RETRY_ID));
	}, []);

	return (
		<Notice
			tone="error"
			title={t("login:unreachable")}
			actions={
				<Button
					id={RETRY_ID}
					size="sm"
					icon="refresh"
					onClick={() => {
						retried = true;
						onRetry();
					}}
				>
					{t("common:actions.retry")}
				</Button>
			}
		>
			{t("login:unreachableHint")}
		</Notice>
	);
}
