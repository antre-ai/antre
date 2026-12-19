// What draws over a page and is asked for from anywhere: questions, toasts, menus, tooltips.

import { render } from "preact";
import { mountContextMenuHost } from "./components/ui/Menu";
import { TooltipHost } from "./components/ui/Tooltip";
import { ConfirmHost } from "./confirm";
import { ToastHost } from "./ui";

/** Once per entry (app, login, onboarding), and early: a toast is only read out in a region that was there before it. */
export function mountHosts(): void {
	const root = document.createElement("div");
	root.id = "hostsRoot";
	document.body.appendChild(root);
	render(
		<>
			<ConfirmHost />
			<ToastHost />
			<TooltipHost />
		</>,
		root,
	);
	mountContextMenuHost();
}
