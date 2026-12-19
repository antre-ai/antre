// Every component of src/components/ui/ in every state, one page per family.
// For development and for e2e/gallery: run `npm run gallery`.

import { render, type VNode } from "preact";
import { useState } from "preact/hooks";
import { PageHeader } from "../src/components/ui/Card";
import { Segmented } from "../src/components/ui/Segmented";
import { TabBar, TabPanel } from "../src/components/ui/Tabs";
import { TooltipHost } from "../src/components/ui/Tooltip";
import { init } from "../src/i18n";
import { initTheme, setThemeMode, type ThemeMode, themeMode } from "../src/theme";
import { ActionsPage } from "./pages/actions";
import { CasesPage } from "./pages/cases";
import { ChoicesPage } from "./pages/choices";
import { ContentPage } from "./pages/content";
import { FeedbackPage } from "./pages/feedback";
import { FieldsPage } from "./pages/fields";
import { OutcomesPage } from "./pages/outcomes";
import { OverlaysPage } from "./pages/overlays";
import { TokensPage } from "./pages/tokens";

const PAGES = [
	{ id: "actions", label: "Actions", view: ActionsPage },
	{ id: "fields", label: "Fields", view: FieldsPage },
	{ id: "choices", label: "Choices", view: ChoicesPage },
	{ id: "content", label: "Content", view: ContentPage },
	{ id: "feedback", label: "Feedback", view: FeedbackPage },
	{ id: "outcomes", label: "Outcomes", view: OutcomesPage },
	{ id: "overlays", label: "Overlays", view: OverlaysPage },
	{ id: "tokens", label: "Tokens and icons", view: TokensPage },
	{ id: "cases", label: "Hard cases", view: CasesPage },
] as const;

type PageId = (typeof PAGES)[number]["id"];

function pageFromUrl(): PageId {
	const asked = new URLSearchParams(window.location.search).get("page");
	return PAGES.find((page) => page.id === asked)?.id ?? "actions";
}

function Gallery(): VNode {
	const [active, setActive] = useState(pageFromUrl);
	const [theme, setThemeState] = useState<ThemeMode>(themeMode);
	const { view: View } = PAGES.find((page) => page.id === active) ?? PAGES[0];
	const open = (id: PageId): void => {
		const url = new URL(window.location.href);
		url.searchParams.set("page", id);
		window.history.replaceState(null, "", url);
		setActive(id);
	};
	return (
		<>
			<TooltipHost />
			<main className="g-page">
				<PageHeader
					title="Antre component gallery"
					subtitle="Every component of src/components/ui/ in every state. The rules are in docs/src/design-system.md."
					actions={
						<Segmented
							label="Theme"
							value={theme}
							onChange={(mode) => {
								setThemeMode(mode);
								setThemeState(mode);
							}}
							options={[
								{ value: "system", label: "System" },
								{ value: "dark", label: "Dark" },
								{ value: "light", label: "Light" },
							]}
						/>
					}
				/>
				<TabBar label="Families" tabs={PAGES} active={active} onChange={open} idBase="gallery" />
				<TabPanel idBase="gallery" tab={active} className="g-page-body">
					<View />
				</TabPanel>
			</main>
		</>
	);
}

initTheme();
const root = document.getElementById("gallery");
init().then(() => {
	if (root) render(<Gallery />, root);
	document.documentElement.dataset.ready = "true";
});
