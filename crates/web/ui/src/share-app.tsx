// ── Page of a shared conversation ───────────────────────────
//
// The server writes the whole conversation, escaped: this adds what needs a
// script. Its content is hostile by default, and runs in front of people who
// may be signed in here: nothing of it becomes HTML, and the policy of the page
// allows no inline script.

import { renderAudioPlayer } from "./audio-player";
import { highlightWithoutWasm } from "./code-highlight";
import { Segmented } from "./components/ui/Segmented";
import { applyTip } from "./components/ui/Tooltip";
import { scrollBehaviour } from "./components/ui/viewport";
import { formatDateTime, formatFullDateTime } from "./format";
import { locale } from "./i18n";
import { SharedMarkdown } from "./share/SharedMarkdown";
import "./share/share.css";
import { render, type VNode } from "preact";
import { useState } from "preact/hooks";
import { applyLanguage, type ShareTexts } from "./share/texts";
import { initTheme, setThemeMode, type ThemeMode, themeMode } from "./theme";

function ThemeSwitch({ texts }: { texts: ShareTexts }): VNode {
	const [mode, setMode] = useState<ThemeMode>(themeMode);
	return (
		<Segmented
			size="sm"
			label={texts.theme}
			value={mode}
			onChange={(picked) => {
				setThemeMode(picked);
				setMode(picked);
			}}
			options={[
				{ value: "light", label: texts.lightTheme, icon: "sun", iconOnly: true },
				{ value: "system", label: texts.systemTheme, icon: "monitor", iconOnly: true },
				{ value: "dark", label: texts.darkTheme, icon: "moon", iconOnly: true },
			]}
		/>
	);
}

function all(selector: string): HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>(selector)];
}

function showTimes(): void {
	for (const time of all("time[data-epoch-ms]")) {
		const sent = Number(time.dataset.epochMs);
		time.textContent = formatDateTime(sent);
		applyTip(time, formatFullDateTime(sent));
	}
}

function showMarkdown(texts: ShareTexts): void {
	for (const holder of all("[data-markdown]")) {
		const source = holder.textContent ?? "";
		holder.textContent = "";
		try {
			render(<SharedMarkdown source={source} texts={texts} />, holder);
			holder.removeAttribute("data-markdown");
		} catch (error) {
			console.warn("[share] a message stays as plain text:", error);
			holder.textContent = source;
		}
	}
}

function connectImages(): void {
	const viewer = document.querySelector<HTMLDialogElement>("#imageViewer");
	const picture = viewer?.querySelector("img");
	if (!(viewer && picture)) return;
	for (const button of all("[data-full-image]")) {
		button.addEventListener("click", () => {
			picture.src = button.dataset.fullImage ?? "";
			viewer.showModal();
		});
	}
	viewer.addEventListener("click", (event) => {
		if (event.target !== picture) viewer.close();
	});
	viewer.addEventListener("close", () => picture.removeAttribute("src"));
}

/** One voice message follows the other. */
function connectAudio(texts: ShareTexts): void {
	const holders = all("[data-audio]");
	holders.forEach((holder, index) => {
		renderAudioPlayer(holder, holder.dataset.audio ?? "", {
			labels: { play: texts.play, pause: texts.pause },
			onEnded: () => {
				const next = holders[index + 1];
				next?.scrollIntoView({ behavior: scrollBehaviour(), block: "center" });
				next?.querySelector("button")?.click();
			},
		});
	});
}

initTheme();
const { language, texts } = applyLanguage();
locale.value = language;
highlightWithoutWasm();

const themeSlot = document.getElementById("themeSwitch");
if (themeSlot) render(<ThemeSwitch texts={texts} />, themeSlot);
showTimes();
showMarkdown(texts);
connectImages();
connectAudio(texts);
