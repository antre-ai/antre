import type { VNode } from "preact";
import { Button } from "../../../components/ui/Button";
import { isPhone } from "../../../components/ui/viewport";
import { useTranslation } from "../../../i18n";
import { navigate } from "../../../router";
import { routes } from "../../../routes";
import { projects } from "../../../stores/project-store";
import { openProjectPicker } from "../pickers/ProjectPicker";
import { closeDock, showDock } from "./store";

/** Opens the list of projects of the chat toolbar, which knows how to give one to the session. */
function openPicker(): void {
	if (!isPhone()) {
		requestAnimationFrame(() => openProjectPicker());
		return;
	}
	// The dock covers the toolbar: it comes back with the files of the project.
	closeDock();
	requestAnimationFrame(() => openProjectPicker(showDock));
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
