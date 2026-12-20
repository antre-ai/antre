import type { ComponentChildren, VNode } from "preact";
import { t } from "../../i18n";
import { Button } from "./Button";
import { useInView } from "./into-view";
import { Notice, type NoticeProps } from "./Notice";

interface RetryNoticeProps extends Omit<NoticeProps, "tone" | "actions" | "onDismiss"> {
	onRetry: () => void;
	/** It is being asked for again. Keep the notice until the answer: its button keeps the focus. */
	retrying?: boolean;
	/** Something else is at work. */
	disabled?: boolean;
	/** The id of the button, for `focusNext`, when a retry takes the notice away before the answer. */
	retryId?: string;
}

/** What could not be read and why, where it would be, with the button that asks again. What was read before may stay. */
export function RetryNotice({ onRetry, retrying, disabled, retryId, ...notice }: RetryNoticeProps): VNode {
	return (
		<Notice
			{...notice}
			tone="error"
			actions={
				<Button id={retryId} size="sm" busy={retrying} disabled={disabled} onClick={onRetry}>
					{t("common:actions.retry")}
				</Button>
			}
		/>
	);
}

/** What was refused and why, for the `error` of the `ListRow` that asked for it. One line for each thing that failed. */
export function RowFailure({ children }: { children: string | ReadonlyArray<string> }): VNode {
	const box = useInView<HTMLDivElement>();
	const lines = typeof children === "string" ? [children] : children;
	return (
		<div ref={box} role="alert">
			{lines.map((line) => (
				<div key={line}>{line}</div>
			))}
		</div>
	);
}

interface RefusalNoticeProps {
	/** What it was about, when the place does not say it. */
	title?: ComponentChildren;
	/** Nothing is drawn without one. */
	reason: string;
}

/** Why a step of a wizard was refused, for an answer too long for the `FormMessage` beside the buttons. */
export function RefusalNotice({ title, reason }: RefusalNoticeProps): VNode | null {
	const box = useInView<HTMLDivElement>();
	if (!reason) return null;
	return (
		<div ref={box} className="an-refusal">
			<Notice tone="error" title={title}>
				{reason}
			</Notice>
		</div>
	);
}
