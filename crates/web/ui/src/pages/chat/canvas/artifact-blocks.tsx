// ── Inline previews of HTML code blocks in replies ──────────
//
// A "Preview" button on ```html blocks stages the snippet on the render
// origin and shows it below the block in the shared sandboxed frame.

import { useState } from "preact/hooks";
import { t } from "../../../i18n";
import { stageFrame } from "./api";
import { parseFrameMessage, withHostHash } from "./bridge";
import { SandboxFrame } from "./SandboxFrame";

const PREVIEWABLE = new Set(["html", "htm", "svg"]);
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 1200;

export function ArtifactFrame({ url }: { url: string }) {
	const [height, setHeight] = useState(320);
	return (
		<SandboxFrame
			src={withHostHash(url)}
			title={t("canvas:artifactTitle")}
			className="inline-frame mt-2"
			style={{ height: `${height}px` }}
			lazy={true}
			testId="artifact-frame"
			onMessage={(event) => {
				const message = parseFrameMessage(event.data);
				if (message?.type === "resize") {
					setHeight(Math.min(Math.max(Math.ceil(message.height), MIN_HEIGHT), MAX_HEIGHT));
				}
			}}
		/>
	);
}

export function isPreviewable(lang: string | undefined): boolean {
	return PREVIEWABLE.has((lang ?? "").toLowerCase());
}

/** Stage an HTML or SVG snippet on the render origin and return its URL. */
export async function stageArtifact(lang: string, source: string): Promise<string> {
	const html = lang.toLowerCase() === "svg" ? `<!doctype html><body style="margin:0">${source}</body>` : source;
	const link = await stageFrame("artifact", html);
	return link.url;
}
