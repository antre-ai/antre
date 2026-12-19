// ── QR code for a pairing link ───────────────────────────────

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { takeLostFocus } from "../next-focus";
import { formatCountdown } from "./api";

interface PairingCodeCardProps {
	code: string;
	qrSvg?: string;
	secondsLeft: number;
	qrLabel: string;
	expiresLabel: string;
}

/** The server's SVG goes through a blob URL and an <img>, so no markup from
 * the response ever lands in the page's DOM. */
function useSvgUrl(svg: string | undefined): string | null {
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		if (!svg) {
			setUrl(null);
			return undefined;
		}
		const next = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
		setUrl(next);
		return () => URL.revokeObjectURL(next);
	}, [svg]);
	return url;
}

export function PairingCodeCard({ code, qrSvg, secondsLeft, qrLabel, expiresLabel }: PairingCodeCardProps): VNode {
	const url = useSvgUrl(qrSvg);
	const codeRef = useRef<HTMLDivElement>(null);

	// The button that asked for the code is gone: a screen reader now reads the code.
	useEffect(() => takeLostFocus(codeRef.current), []);

	return (
		<div className="flex flex-col items-center gap-3" data-testid="pairing-code-card">
			{/* The picture brings its own white ground and margin, which a camera needs in the dark theme too. */}
			{url ? <img src={url} alt={qrLabel} className="size-[200px] rounded-corner-m" /> : null}
			<div
				ref={codeRef}
				className="select-all font-code text-2xl tracking-widest text-ink-strong"
				data-testid="pairing-code"
			>
				{code}
			</div>
			<div className="an-type-caption text-ink-muted">
				{expiresLabel} {formatCountdown(secondsLeft)}
			</div>
		</div>
	);
}
