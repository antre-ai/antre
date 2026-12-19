// ── Code blocks in the app ──────────────────────────────────
//
// A fence, with an artifact card for HTML and SVG.

import { useTranslation } from "../i18n";
import { isPreviewable, SnippetBlock } from "../pages/chat/canvas/artifact-blocks";
import { copyToClipboard } from "../ui";
import { CodeFence, fenceLanguage } from "./CodeFence";
import type { CodeProps } from "./MarkdownBlocks";

export function CodeBlock({ text, lang, open }: CodeProps) {
	const { t } = useTranslation("chat");
	const language = fenceLanguage(lang);
	return (
		<>
			<CodeFence
				text={text}
				lang={lang}
				open={open}
				copyTexts={{ label: t("code.copyLabel"), copy: t("code.copy"), copied: t("code.copied") }}
				onCopy={(code) => copyToClipboard(code, "", t("menu.copyFailed"))}
			/>
			{!open && isPreviewable(language) ? <SnippetBlock lang={language} code={text} /> : null}
		</>
	);
}
