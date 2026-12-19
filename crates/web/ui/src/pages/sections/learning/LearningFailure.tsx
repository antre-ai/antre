import type { VNode } from "preact";
import { Button } from "../../../components/ui/Button";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";

interface LearningFailureProps {
	message: string;
	onRetry: () => void;
}

/** What a tab could not read. */
export function LearningFailure({ message, onRetry }: LearningFailureProps): VNode {
	return (
		<Notice
			tone="error"
			title={t("learning:errors.load")}
			actions={
				<Button size="sm" onClick={onRetry}>
					{t("common:actions.retry")}
				</Button>
			}
		>
			{message}
		</Notice>
	);
}
