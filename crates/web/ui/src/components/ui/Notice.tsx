import type { ComponentChildren, VNode } from "preact";
import { t } from "../../i18n";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./IconButton";
import { useInView } from "./into-view";
import type { RootProps } from "./root-props";

export type NoticeTone = "neutral" | "info" | "ok" | "warn" | "error";

export const NOTICE_ICONS: Record<NoticeTone, IconName> = {
	neutral: "info",
	info: "info",
	ok: "check",
	warn: "warn",
	error: "warn",
};

export interface NoticeProps extends RootProps {
	/** `neutral` is for help that is not news. */
	tone?: NoticeTone;
	/** What happened, in a few words. */
	title?: ComponentChildren;
	/** What it means and what to do. */
	children?: ComponentChildren;
	/** Buttons of size `sm`; one primary at most. */
	actions?: ComponentChildren;
	/** Raw output of a failure, folded. */
	details?: string;
	/** One line with its buttons at the end, for the chat and the bars above it. */
	compact?: boolean;
	onDismiss?: () => void;
	/**
	 * `alert` interrupts the screen reader when it appears. For news that can wait, draw the notice in
	 * a wrapper with `aria-live="polite"` that is always in the page.
	 */
	live?: "alert" | "off";
	className?: string;
}

/** A message in the page that stays until its cause is gone. A passing one is a toast. */
export function Notice({
	tone = "info",
	title,
	children,
	actions,
	details,
	compact,
	onDismiss,
	live = tone === "error" ? "alert" : "off",
	className,
	...rest
}: NoticeProps): VNode {
	const buttons = actions ? <div className="an-actions">{actions}</div> : null;
	const text = (
		<div className="an-banner__text">
			{title ? <div className="an-banner__title">{title}</div> : null}
			{children ? <div>{children}</div> : null}
			{details ? (
				<details className="an-disclosure">
					<summary>{t("common:labels.details")}</summary>
					<pre className="an-term">{details}</pre>
				</details>
			) : null}
			{compact ? null : buttons}
		</div>
	);
	return (
		<div
			{...rest}
			role={live === "off" ? undefined : live}
			className={classNames("an-banner", `an-banner--${tone}`, compact && "an-banner--compact", className)}
		>
			<Icon name={NOTICE_ICONS[tone]} />
			{compact ? (
				<div className="an-banner__line">
					{text}
					{buttons}
				</div>
			) : (
				text
			)}
			{onDismiss ? <IconButton icon="x" label={t("common:banners.dismiss")} onClick={onDismiss} /> : null}
		</div>
	);
}

interface FormMessageProps extends RootProps {
	/** What went wrong. */
	error?: ComponentChildren;
	/** Why, on a second line, when `error` is only the name of what failed. */
	reason?: ComponentChildren;
	success?: ComponentChildren;
	className?: string;
}

/** The outcome of a form, on the line of its buttons. A wrong field says so itself (`Field` error). */
export function FormMessage({ error, reason, success, className, ...rest }: FormMessageProps): VNode {
	const box = useInView<HTMLDivElement>();
	if (error) {
		return (
			<div
				{...rest}
				ref={box}
				key="error"
				role="alert"
				className={classNames("an-form-message", "is-error", className)}
			>
				<Icon name="warn" size="sm" />
				<span>
					{error} {reason ? <span className="an-form-message__reason">{reason}</span> : null}
				</span>
			</div>
		);
	}
	// Drawn empty too: a status is announced when its text changes, not when it arrives with its text.
	return (
		<div {...rest} key="status" role="status" className={classNames("an-form-message", "is-ok", className)}>
			{success ? (
				<>
					<Icon name="check" size="sm" />
					<span>{success}</span>
				</>
			) : null}
		</div>
	);
}
