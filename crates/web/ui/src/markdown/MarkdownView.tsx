// ── Markdown in the app ─────────────────────────────────────

import { CodeBlock, CopyableCode } from "./CodeBlock";
import {
	LinkedImage,
	MarkdownBlocks,
	MarkdownParts,
	type MarkdownPartsValue,
	type MarkdownProps,
	WebImage,
} from "./MarkdownBlocks";

const PARTS: MarkdownPartsValue = { Code: CodeBlock, Image: WebImage };
const FOREIGN_PARTS: MarkdownPartsValue = { Code: CopyableCode, Image: LinkedImage };

interface Props extends MarkdownProps {
	/** Written by a mod: an image is a link, as it could load any address, and no code has a preview. */
	foreign?: boolean;
}

export function Markdown({ foreign = false, ...props }: Props) {
	return (
		<MarkdownParts.Provider value={foreign ? FOREIGN_PARTS : PARTS}>
			<MarkdownBlocks {...props} />
		</MarkdownParts.Provider>
	);
}
