import type { VNode } from "preact";
import { MenuButton, type MenuSpec } from "./ui/Menu";

interface RowMenuProps {
	label: string;
	getMenu: () => MenuSpec | null;
	size?: "sm" | "md";
	/** An action of the row is still running: the menu stays closed. */
	busy?: boolean;
}

/** The menu button of a row. Not `disabled` while busy: it would lose the focus that the menu gave back. */
export function RowMenu({ getMenu, busy, ...rest }: RowMenuProps): VNode {
	return (
		<MenuButton
			{...rest}
			getMenu={() => (busy ? null : getMenu())}
			aria-busy={busy || undefined}
			aria-disabled={busy || undefined}
		/>
	);
}
