import { render } from "preact";
import { EntryBrand } from "./entry-brand";
import { mountHosts } from "./hosts";
import { init as initI18n, t } from "./i18n";
import { captureLaunchSetupCode } from "./onboarding/launch-setup-code";
import * as S from "./state";
import { initTheme, injectMarkdownStyles } from "./theme";
import "./time-format";
import { Button } from "./components/ui/Button";
import { Notice } from "./components/ui/Notice";

// Expose state module for E2E test WS mocking via shims.
window.__antre_state = S;

captureLaunchSetupCode();
initTheme();
injectMarkdownStyles();
mountHosts();
const i18nReady = initI18n().catch((err: unknown) => {
	console.warn("[i18n] onboarding init failed", err);
});

const root = document.getElementById("onboardingRoot");
if (!root) {
	throw new Error("onboarding root element not found");
}

function showFallbackError(container: HTMLElement): void {
	container.className = "onboarding-page";
	render(
		<div className="onboarding-shell">
			<EntryBrand />
			<div className="entry-card onboarding-card an-type-body">
				<Notice
					tone="error"
					actions={
						<Button size="sm" icon="refresh" onClick={() => location.reload()}>
							{t("common:actions.reload")}
						</Button>
					}
				>
					{t("onboarding:loadFailed")}
				</Notice>
			</div>
		</div>,
		container,
	);
}

i18nReady.finally(() => {
	import("./onboarding-view")
		.then((mod) => {
			if (typeof mod.mountOnboarding !== "function") {
				throw new Error("onboarding module did not export mountOnboarding");
			}
			mod.mountOnboarding(root);
		})
		.catch((err: unknown) => {
			console.error("[onboarding] failed to load onboarding module", err);
			showFallbackError(root);
		});
});
