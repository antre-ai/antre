import type { ComponentChildren, VNode } from "preact";
import { t } from "../../i18n";
import { Button } from "./Button";
import { classNames } from "./class-names";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { NOTICE_ICONS, type NoticeTone } from "./Notice";
import type { RootProps } from "./root-props";

export interface ToastProps extends RootProps {
	tone?: NoticeTone;
	/** The outcome, in two to four words. */
	title: ComponentChildren;
	/** One line of detail. */
	children?: ComponentChildren;
	/** One at most: undo, or go and see. */
	action?: { label: string; onClick: () => void };
	onDismiss?: () => void;
	className?: string;
}

export function Toast({ tone = "info", title, children, action, onDismiss, className, ...rest }: ToastProps): VNode {
	return (
		<div
			{...rest}
			role={tone === "error" ? "alert" : undefined}
			className={classNames("an-toast", `an-toast--${tone}`, className)}
		>
			<Icon name={NOTICE_ICONS[tone]} className="an-toast__icon" />
			<div className="an-grow">
				<div className="an-toast__title">{title}</div>
				{children ? <div className="an-toast__text">{children}</div> : null}
			</div>
			{action ? (
				<Button size="sm" onClick={action.onClick}>
					{action.label}
				</Button>
			) : null}
			{onDismiss ? <IconButton icon="x" label={t("common:banners.dismiss")} onClick={onDismiss} /> : null}
		</div>
	);
}

/**
 * Where toasts stack: bottom right, or the bottom edge on phones. One per page,
 * mounted even while empty: it is what announces the toasts.
 */
export function ToastRegion({ children }: { children?: ComponentChildren }): VNode {
	return (
		<div className="an-toasts" aria-live="polite">
			{children}
		</div>
	);
}
