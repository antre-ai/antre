import type { VNode } from "preact";
import { Button } from "../../../components/ui/Button";
import { isPhone } from "../../../components/ui/viewport";
import { useTranslation } from "../../../i18n";
import { navigate } from "../../../router";
import { routes } from "../../../routes";
import { projects } from "../../../stores/project-store";
import { closeDock } from "./store";

/** Opens the list of projects of the chat toolbar, which knows how to give one to the session. */
function openPicker(): void {
	// The dock covers the toolbar.
	if (isPhone()) closeDock();
	requestAnimationFrame(() => {
		const picker = document.getElementById("projectComboBtn");
		picker?.focus();
		picker?.click();
	});
}

/** The way out of a pane that needs a project. */
export function PickProject(): VNode {
	const { t } = useTranslation("panes");
	const page = routes.projects;
	if (projects.value.length === 0 && page) {
		return (
			<Button size="sm" variant="primary" icon="plus" onClick={() => navigate(page)}>
				{t("addProject")}
			</Button>
		);
	}
	return (
		<Button size="sm" variant="primary" icon="folder" onClick={openPicker}>
			{t("pickProject")}
		</Button>
	);
}
