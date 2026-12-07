// ── Icon-only button (design system `an-btn--icon`) ──────────

import type { VNode } from "preact";

export interface IconButtonProps {
	/** Icon name from `theme/icons.css`, without the `an-i-` prefix. */
	icon: string;
	/** Read by screen readers and shown as the tooltip. */
	label: string;
	/** Tooltip when it should say more than `label`, e.g. why the button is disabled. */
	title?: string;
	onClick: (event: MouseEvent) => void;
	disabled?: boolean;
	/** Shows a spinner instead of the icon and disables the button. */
	busy?: boolean;
	tone?: "default" | "danger" | "active";
	size?: "sm" | "md";
	pressed?: boolean;
	expanded?: boolean;
	testId?: string;
	className?: string;
}

export function IconButton({
	icon,
	label,
	title,
	onClick,
	disabled = false,
	busy = false,
	tone = "default",
	size = "sm",
	pressed,
	expanded,
	testId,
	className = "",
}: IconButtonProps): VNode {
	const classes = [
		"an-btn",
		"an-btn--ghost",
		"an-btn--icon",
		size === "sm" ? "an-btn--sm" : "",
		tone === "danger" ? "an-icon-btn--danger" : "",
		tone === "active" ? "an-icon-btn--active" : "",
		className,
	]
		.filter(Boolean)
		.join(" ");
	return (
		<button
			type="button"
			className={classes}
			aria-label={label}
			title={title ?? label}
			aria-pressed={pressed}
			aria-expanded={expanded}
			aria-busy={busy || undefined}
			disabled={disabled || busy}
			data-testid={testId}
			onClick={onClick}
		>
			{busy ? (
				<span className="an-spin" aria-hidden="true" />
			) : (
				<span className={`an-i an-i-${icon}${size === "sm" ? " an-i--sm" : ""}`} aria-hidden="true" />
			)}
		</button>
	);
}
