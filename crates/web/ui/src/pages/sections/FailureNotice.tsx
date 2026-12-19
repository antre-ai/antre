import type { VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { t } from "../../i18n";
import type { Failure } from "./refusal";

/** Why a button was refused, in the row of that button: above a long list nobody would see it. */
export function Refused({ failure }: { failure: Failure }): VNode {
	const box = useRef<HTMLDivElement>(null);
	// The row may be the last one that fits in the window.
	useLayoutEffect(() => box.current?.scrollIntoView({ block: "nearest" }), [failure]);
	return (
		<div ref={box}>
			<Notice tone="error" title={failure.title}>
				{failure.reason}
			</Notice>
		</div>
	);
}

interface NotLoadedProps {
	failure: Failure | null;
	onRetry: () => void;
}

/** Why a list could not be read, where the list is. What was read before may still be above it. */
export function NotLoaded({ failure, onRetry }: NotLoadedProps): VNode | null {
	if (!failure) return null;
	return (
		<Notice
			tone="error"
			title={failure.title}
			actions={
				<Button size="sm" onClick={onRetry}>
					{t("common:actions.retry")}
				</Button>
			}
		>
			{failure.reason}
		</Notice>
	);
}
