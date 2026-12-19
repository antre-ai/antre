import type { VNode } from "preact";
import { RetryNotice } from "../../components/RetryNotice";
import { t } from "../../i18n";
import { fetchAll, loadFailed, loading } from "./store";

/** Skills and repositories come in one answer: says that it did not arrive, above what is still shown. */
export function LoadFailure(): VNode | null {
	if (!loadFailed.value) return null;
	return <RetryNotice title={t("skills:loadFailed")} busy={loading.value} onRetry={fetchAll} />;
}
