// ── Code blocks in the app ──────────────────────────────────

import { useTranslation } from "../i18n";
import { isPreviewable, SnippetBlock } from "../pages/chat/canvas/artifact-blocks";
import { copyToClipboard } from "../ui";
import { CodeFence, fenceLanguage } from "./CodeFence";
import type { CodeProps } from "./MarkdownBlocks";

export function CopyableCode(props: CodeProps) {
	const { t } = useTranslation("chat");
	return (
		<CodeFence
			{...props}
			copyTexts={{ label: t("code.copyLabel"), copy: t("code.copy"), copied: t("code.copied") }}
			onCopy={(code) => copyToClipboard(code, "", t("menu.copyFailed"))}
		/>
	);
}

/** The same, with an artifact card for HTML and SVG. */
export function CodeBlock(props: CodeProps) {
	const language = fenceLanguage(props.lang);
	return (
		<>
			<CopyableCode {...props} />
			{!props.open && isPreviewable(language) ? <SnippetBlock lang={language} code={props.text} /> : null}
		</>
	);
}
