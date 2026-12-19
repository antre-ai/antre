import type { VNode } from "preact";
import { RetryNotice } from "./components/ui/Failures";
import { focusNext } from "./components/ui/kept-focus";
import { t } from "./i18n";

const RETRY_ID = "retry-connection";

/** Before the app, when the server did not say whether the user is signed in. */
export function UnreachableNotice({ onRetry }: { onRetry: () => void }): VNode {
	return (
		<RetryNotice
			title={t("login:unreachable")}
			retryId={RETRY_ID}
			onRetry={() => {
				// The notice is gone while it tries again: when it comes back, so does the focus.
				focusNext(`#${RETRY_ID}`);
				onRetry();
			}}
		>
			{t("login:unreachableHint")}
		</RetryNotice>
	);
}
