// The banner that says a newer version exists, drawn by the template of the page.

import { CodeBlock } from "./components/ui/CodeBlock";
import { confirmAction } from "./confirm";
import { onEvent } from "./events";
import * as gon from "./gon";
import { t } from "./i18n";
import { fetchOrThrow, withReason } from "./refusal";
import { copyToClipboard, showToast } from "./ui";

const DISMISSED_KEY = "antre-update-dismissed-version";

interface AvailableUpdate {
	available?: boolean;
	latest_version?: string | null;
	release_url?: string | null;
}

/** What the server did when it was asked to update. */
interface UpdateAnswer {
	restarting?: boolean;
	status?: string;
	/** What to run by hand when it cannot do it by itself. */
	command?: string;
	error?: string;
}

let latestVersion: string | null = null;

function show(value: unknown): void {
	const banner = document.getElementById("updateBanner");
	if (!banner) return;
	const update = value as AvailableUpdate | null;
	latestVersion = update?.latest_version || null;
	const dismissed = latestVersion !== null && localStorage.getItem(DISMISSED_KEY) === latestVersion;
	banner.style.display = update?.available && !dismissed ? "" : "none";
	const version = document.getElementById("updateLatestVersion");
	if (version) version.textContent = latestVersion ? `v${latestVersion}` : "";
	const release = document.getElementById("updateReleaseLink") as HTMLAnchorElement | null;
	if (release && update?.release_url) release.href = update.release_url;
}

function dismiss(): void {
	if (latestVersion) localStorage.setItem(DISMISSED_KEY, latestVersion);
	const banner = document.getElementById("updateBanner");
	if (banner) banner.style.display = "none";
}

async function showCommand(command: string): Promise<void> {
	const copy = await confirmAction({
		title: t("common:update.manualTitle"),
		text: <CodeBlock text={command} label={t("common:update.command")} copy={false} wrap />,
		confirmLabel: t("common:update.copyCommand"),
	});
	if (copy) await copyToClipboard(command);
}

async function updateNow(button: HTMLButtonElement): Promise<void> {
	const say = (key: string, busy = false): void => {
		button.dataset.i18n = key;
		button.textContent = t(key);
		button.disabled = busy;
	};
	say("common:update.updating", true);
	try {
		const response = await fetchOrThrow("/api/system/update", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		});
		const answer: UpdateAnswer = await response.json();
		if (answer.error) throw new Error(answer.error);
		if (answer.restarting) {
			say("common:update.restarting", true);
		} else if (answer.status === "already_up_to_date") {
			say("common:update.upToDate", true);
		} else {
			say("common:banners.updateNow");
			if (answer.command) await showCommand(answer.command);
		}
	} catch (error) {
		say("common:banners.updateNow");
		showToast(withReason(t("common:update.failed"), error), "error");
	}
}

export function initUpdateBanner(): void {
	document.getElementById("updateDismissBtn")?.addEventListener("click", dismiss);
	const button = document.getElementById("updateNowBtn") as HTMLButtonElement | null;
	button?.addEventListener("click", () => void updateNow(button));
	show(gon.get("update"));
	gon.onChange("update", show);
	onEvent("update.available", show);
}
