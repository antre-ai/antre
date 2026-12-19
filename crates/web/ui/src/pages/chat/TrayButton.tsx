import type { ComponentChildren, VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { Icon, type IconName } from "../../components/ui/Icon";

interface TrayButtonProps {
	icon: IconName;
	/** Work goes on behind it: the icon takes the colour of a working agent. */
	running: boolean;
	expanded: boolean;
	onToggle: () => void;
	children: ComponentChildren;
}

/** Counts the background work of a session next to the run status, and shows or hides its list. */
export function TrayButton({ icon, running, expanded, onToggle, children }: TrayButtonProps): VNode {
	return (
		<Button
			variant="ghost"
			size="sm"
			icon={<Icon name={icon} size="sm" className={running ? "text-lantern" : undefined} />}
			iconEnd={expanded ? "chevron-down" : "chevron-right"}
			aria-expanded={expanded}
			onClick={onToggle}
		>
			{children}
		</Button>
	);
}
