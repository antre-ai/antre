// Markdown of a shared conversation: the renderer and the URL filters of the
// chat, with parts that ask nothing of the app or of other sites.

import type { VNode } from "preact";
import { createContext } from "preact";
import { useContext, useState } from "preact/hooks";
import { writeClipboard } from "../clipboard";
import { CodeFence } from "../markdown/CodeFence";
import {
	type CodeProps,
	type ImageProps,
	MarkdownBlocks,
	MarkdownParts,
	type MarkdownPartsValue,
} from "../markdown/MarkdownBlocks";
import type { ShareTexts } from "./texts";

const Texts = createContext<ShareTexts | null>(null);

function SharedCode(props: CodeProps): VNode {
	const texts = useContext(Texts) as ShareTexts;
	const [refused, setRefused] = useState(false);
	const copy = async (code: string): Promise<boolean> => {
		const ok = await writeClipboard(code);
		setRefused(!ok);
		return ok;
	};
	return (
		<>
			<CodeFence
				{...props}
				copyTexts={{ label: texts.copyCode, copy: texts.copy, copied: texts.copied }}
				onCopy={copy}
			/>
			{refused ? (
				<p role="status" className="share-hint">
					{texts.copyFailed}
				</p>
			) : null}
		</>
	);
}

/** Loading an image of another site would tell it who reads the conversation. */
function LinkedImage({ src, alt, linked }: ImageProps): VNode {
	if (linked) return <>{alt || src}</>;
	return (
		<a href={src} target="_blank" rel="noopener noreferrer">
			{alt || src}
		</a>
	);
}

const PARTS: MarkdownPartsValue = { Code: SharedCode, Image: LinkedImage };

export function SharedMarkdown({ source, texts }: { source: string; texts: ShareTexts }): VNode {
	return (
		<Texts.Provider value={texts}>
			<MarkdownParts.Provider value={PARTS}>
				<MarkdownBlocks text={source} />
			</MarkdownParts.Provider>
		</Texts.Provider>
	);
}
