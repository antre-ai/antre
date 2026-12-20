// The banner that says a newer version exists, drawn by the template of the page.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button } from "./components/ui/Button";
import { CodeBlock } from "./components/ui/CodeBlock";
import { renderInto } from "./components/ui/render";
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

type Stage = "ready" | "updating" | "restarting" | "upToDate";

const STAGE_LABELS: Record<Stage, string> = {
	ready: "common:banners.updateNow",
	updating: "common:update.updating",
	restarting: "common:update.restarting",
	upToDate: "common:update.upToDate",
};

function UpdateButton(): VNode {
	const [stage, setStage] = useState<Stage>("ready");
	const isDone = stage === "upToDate";

	async function updateNow(): Promise<void> {
		setStage("updating");
		try {
			const response = await fetchOrThrow("/api/system/update", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: "{}",
			});
			const answer: UpdateAnswer = await response.json();
			if (answer.error) throw new Error(answer.error);
			if (answer.restarting) return setStage("restarting");
			if (answer.status === "already_up_to_date") return setStage("upToDate");
			setStage("ready");
			if (answer.command) await showCommand(answer.command);
		} catch (error) {
			setStage("ready");
			showToast(withReason(t("common:update.failed"), error), "error");
		}
	}

	return (
		<Button
			variant="primary"
			size="sm"
			busy={stage === "updating" || stage === "restarting"}
			// Its text says why: a `disabledReason` would repeat it in a tooltip.
			aria-disabled={isDone || undefined}
			onClick={isDone ? undefined : () => void updateNow()}
		>
			{t(STAGE_LABELS[stage])}
		</Button>
	);
}

export function initUpdateBanner(): void {
	document.getElementById("updateDismissBtn")?.addEventListener("click", dismiss);
	const actions = document.querySelector("#updateBanner .an-actions");
	if (actions) renderInto(actions, <UpdateButton />);
	show(gon.get("update"));
	gon.onChange("update", show);
	onEvent("update.available", show);
}
