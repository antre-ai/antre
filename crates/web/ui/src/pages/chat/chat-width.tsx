// ── Chat column width: centered reading width or the whole chat area ──
//
// Kept per browser, like the theme, and applied through `data-chat-width` on
// the root element so the thread, session work and composer follow together.

import { signal } from "@preact/signals";
import { render } from "preact";
import { IconButton } from "../../components/ui/IconButton";
import { useTranslation } from "../../i18n";
import * as S from "../../state";

export type ChatWidth = "reading" | "full";

const WIDTH_KEY = "antre-chat-width";

function readWidth(): ChatWidth {
	try {
		return localStorage.getItem(WIDTH_KEY) === "full" ? "full" : "reading";
	} catch {
		return "reading";
	}
}

export const chatWidth = signal<ChatWidth>(readWidth());

function applyWidth(width: ChatWidth): void {
	if (width === "full") document.documentElement.dataset.chatWidth = "full";
	else delete document.documentElement.dataset.chatWidth;
}

applyWidth(chatWidth.value);

export function setChatWidth(width: ChatWidth): void {
	chatWidth.value = width;
	applyWidth(width);
	try {
		if (width === "full") localStorage.setItem(WIDTH_KEY, "full");
		else localStorage.removeItem(WIDTH_KEY);
	} catch {
		// Private windows can refuse storage; the width still applies to this page.
	}
}

export function ChatWidthToggle() {
	const { t } = useTranslation("chat");
	const full = chatWidth.value === "full";
	return (
		<IconButton
			icon={full ? "width-reading" : "width-full"}
			label={full ? t("width.reading") : t("width.full")}
			pressed={full}
			testId="chat-width-toggle"
			onClick={() => setChatWidth(full ? "reading" : "full")}
		/>
	);
}

export function mountChatWidthToggle(): void {
	const mount = S.$("chatWidthToggleMount");
	if (mount) render(<ChatWidthToggle />, mount);
}

export function unmountChatWidthToggle(): void {
	const mount = S.$("chatWidthToggleMount");
	if (mount) render(null, mount);
}
