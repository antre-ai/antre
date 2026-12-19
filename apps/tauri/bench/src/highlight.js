// The chat's code colors without Preact: the tokens of the app's highlighter,
// one span each, as CodeBlock in crates/web/ui/src/markdown/CodeBlock.tsx.

import { highlightToTokens } from "../../../../crates/web/ui/src/code-highlight.ts";

function lineSpan(line, isLast) {
	const lineEl = document.createElement("span");
	for (const { content, style } of line) {
		const tokenEl = document.createElement("span");
		for (const [property, value] of Object.entries(style)) tokenEl.style.setProperty(property, value);
		tokenEl.textContent = content;
		lineEl.append(tokenEl);
	}
	if (!isLast) lineEl.append("\n");
	return lineEl;
}

export async function highlightCodeBlocks(container) {
	for (const code of container.querySelectorAll("pre code[data-lang]")) {
		const lines = await highlightToTokens(code.textContent, code.dataset.lang);
		if (!lines) continue;
		code.classList.add("shiki");
		code.replaceChildren(...lines.map((line, index) => lineSpan(line, index === lines.length - 1)));
	}
}
