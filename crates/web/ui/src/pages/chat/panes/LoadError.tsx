import type { VNode } from "preact";
import { Button } from "../../../components/ui/Button";
import { Notice } from "../../../components/ui/Notice";
import { useTranslation } from "../../../i18n";

interface LoadErrorProps {
	message: string;
	onRetry: () => void;
}

/** Something a pane could not read. */
export function LoadError({ message, onRetry }: LoadErrorProps): VNode {
	const { t } = useTranslation("common");
	return (
		<div className="side-pane__notice">
			<Notice
				tone="error"
				compact
				actions={
					<Button size="sm" icon="refresh" onClick={onRetry}>
						{t("actions.retry")}
					</Button>
				}
			>
				{message}
			</Notice>
		</div>
	);
}
