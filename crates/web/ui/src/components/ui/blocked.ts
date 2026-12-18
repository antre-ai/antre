// A control that cannot act for now but must keep the focus: the native
// `disabled` drops it to the top of the page and hides the reason from
// keyboard and touch users.

export interface BlockedProps {
	/** Shows a spinner and ignores clicks while the action runs. */
	busy?: boolean;
	/** Why the control cannot be used. Disables it and shows the reason as its tooltip. */
	disabledReason?: string;
}

interface BlockedAttributes {
	"aria-busy"?: true;
	"aria-disabled"?: true;
	onClick?: (event: MouseEvent) => void;
}

/** A click handler that does nothing, for a control whose change is still being applied. */
export function ignore(event: MouseEvent): void {
	event.preventDefault();
	event.stopPropagation();
}

/** Spread after the control's own props: it replaces the click handler. */
export function blockedAttributes({ busy, disabledReason }: BlockedProps): BlockedAttributes {
	if (!(busy || disabledReason)) return {};
	return { "aria-busy": busy || undefined, "aria-disabled": true, onClick: ignore };
}
