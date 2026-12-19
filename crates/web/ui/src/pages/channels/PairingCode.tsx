import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Loading } from "../../components/ui/States";
import { t } from "../../i18n";

function qrSvgObjectUrl(svg: string | null): string | null {
	if (!svg) return null;
	try {
		return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
	} catch (_err) {
		return null;
	}
}

interface PairingCodeProps {
	data: string | null;
	svg: string | null;
}

/** The code that the phone scans, or its text when it cannot be drawn. */
export function PairingCode({ data, svg }: PairingCodeProps): VNode {
	const [svgUrl, setSvgUrl] = useState<string | null>(null);

	useEffect(() => {
		const nextUrl = qrSvgObjectUrl(svg);
		setSvgUrl(nextUrl);
		return () => {
			if (nextUrl) URL.revokeObjectURL(nextUrl);
		};
	}, [svg]);

	if (!data) return <Loading block label={t("channels:whatsapp.waitingQr")} />;

	return (
		<div className="flex flex-col items-center gap-3">
			{svgUrl ? (
				<img className="size-50 rounded-corner-m bg-paper p-3" src={svgUrl} alt={t("channels:whatsapp.qrAlt")} />
			) : (
				<code className="block max-h-44 overflow-hidden break-all font-code text-xs text-ink-muted">
					{data.substring(0, 200)}
				</code>
			)}
			<p className="text-center text-sm text-ink-muted">{t("channels:whatsapp.scanHint")}</p>
		</div>
	);
}
