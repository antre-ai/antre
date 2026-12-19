import type { VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { t } from "../../i18n";
import { fetchAll, loadFailed, loading } from "./store";

/** Skills and repositories come in one answer: says that it did not arrive, above what is still shown. */
export function LoadFailure(): VNode | null {
	if (!loadFailed.value) return null;
	return (
		<Notice
			tone="error"
			title={t("skills:loadFailed")}
			actions={
				<Button size="sm" busy={loading.value} onClick={fetchAll}>
					{t("common:actions.retry")}
				</Button>
			}
		/>
	);
}
