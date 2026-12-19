import type { VNode } from "preact";
import { RetryNotice } from "../../../components/RetryNotice";
import { t } from "../../../i18n";

interface LearningFailureProps {
	message: string;
	onRetry: () => void;
}

/** What a tab could not read. */
export function LearningFailure({ message, onRetry }: LearningFailureProps): VNode {
	return (
		<RetryNotice title={t("learning:errors.load")} onRetry={onRetry}>
			{message}
		</RetryNotice>
	);
}
