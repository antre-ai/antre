import type { VNode } from "preact";
import { t } from "../i18n";
import { useFocusHandedOn } from "./keep-focus";
import { Button } from "./ui/Button";
import { Notice, type NoticeProps } from "./ui/Notice";

interface RetryNoticeProps extends Pick<NoticeProps, "title" | "details" | "children"> {
	onRetry: () => void;
	/** It is being asked for again. */
	busy?: boolean;
	disabled?: boolean;
}

/** What could not be read, and the button that asks for it again. */
export function RetryNotice({ onRetry, busy, disabled, ...rest }: RetryNoticeProps): VNode {
	const box = useFocusHandedOn();
	return (
		<div ref={box}>
			<Notice
				{...rest}
				tone="error"
				actions={
					<Button size="sm" busy={busy} disabled={disabled} onClick={onRetry}>
						{t("common:actions.retry")}
					</Button>
				}
			/>
		</div>
	);
}
