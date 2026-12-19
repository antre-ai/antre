// How an element of a design is named for a person. For the agent, see `elementLabel` in prompts.ts.

import { t } from "../../../i18n";
import { oneLine } from "./prompts";
import type { PickedElement } from "./types";

const MAX_CHARS = 60;

const KINDS: Record<string, string> = {
	h1: "heading",
	h2: "heading",
	h3: "heading",
	h4: "heading",
	h5: "heading",
	h6: "heading",
	p: "paragraph",
	a: "link",
	button: "button",
	img: "image",
	svg: "image",
	picture: "image",
	canvas: "image",
	input: "field",
	textarea: "field",
	select: "field",
	ul: "list",
	ol: "list",
};

/** The text of the element, else its stable id, else its selector. */
export function elementName(element: { mid?: string; selector?: string; text?: string }): string {
	return oneLine(element.text ?? "", MAX_CHARS) || element.mid || element.selector || "";
}

/** `the heading “Hello”`, to end a sentence. */
export function elementPhrase(element: PickedElement): string {
	const kind = t(`canvas:elementKind.${KINDS[element.tag] ?? "other"}`);
	const text = oneLine(element.text, MAX_CHARS);
	return text ? t("canvas:elementWithText", { kind, text }) : kind;
}
