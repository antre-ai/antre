// ── Markdown in the app ─────────────────────────────────────

import { CodeBlock } from "./CodeBlock";
import { MarkdownBlocks, MarkdownParts, type MarkdownPartsValue, type MarkdownProps, WebImage } from "./MarkdownBlocks";

const PARTS: MarkdownPartsValue = { Code: CodeBlock, Image: WebImage };

export function Markdown(props: MarkdownProps) {
	return (
		<MarkdownParts.Provider value={PARTS}>
			<MarkdownBlocks {...props} />
		</MarkdownParts.Provider>
	);
}
