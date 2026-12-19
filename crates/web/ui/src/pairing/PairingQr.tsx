// ── QR code for a pairing link ───────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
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
	return (
		<div className="flex flex-col items-center gap-3 py-2" data-testid="pairing-code-card">
			{url ? (
				<div className="rounded-corner-l bg-white p-2 w-[200px] h-[200px]">
					<img src={url} alt={qrLabel} className="block w-full h-full" />
				</div>
			) : null}
			<div className="font-code text-2xl tracking-widest select-all" data-testid="pairing-code">
				{code}
			</div>
			<div className="text-xs text-ink-muted">
				{expiresLabel} {formatCountdown(secondsLeft)}
			</div>
		</div>
	);
}
