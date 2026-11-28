// ── Settings: show a code a new device can type or scan ─────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../i18n";
import { type DeviceView, type PairingOffer, POLL_INTERVAL_MS, pairingApi, useCountdown } from "./api";
import { PairingCodeCard } from "./PairingQr";

interface ConnectDeviceProps {
	onConnected: (device: DeviceView) => void;
}

export function ConnectDevice({ onConnected }: ConnectDeviceProps): VNode {
	const { t } = useTranslation("settings");
	const [offer, setOffer] = useState<PairingOffer | null>(null);
	const [startedAt, setStartedAt] = useState<number | null>(null);
	const [connected, setConnected] = useState<DeviceView | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const secondsLeft = useCountdown(offer?.expires_in ?? null, startedAt);

	useEffect(() => {
		if (!offer) return undefined;
		let stopped = false;
		const timer = setInterval(() => {
			pairingApi
				.offerStatus(offer.id)
				.then((status) => {
					if (stopped) return;
					if (status.status === "used") {
						setOffer(null);
						setConnected(status.device);
						onConnected(status.device);
					} else if (status.status === "gone") {
						setOffer(null);
						setError(t("devices.codeExpired"));
					}
				})
				.catch(() => undefined);
		}, POLL_INTERVAL_MS);
		return () => {
			stopped = true;
			clearInterval(timer);
		};
	}, [offer]);

	function start(): void {
		setError(null);
		setConnected(null);
		setBusy(true);
		pairingApi
			.createOffer()
			.then((created) => {
				setOffer(created);
				setStartedAt(Date.now());
			})
			.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
			.finally(() => setBusy(false));
	}

	function cancel(): void {
		if (offer) pairingApi.cancelOffer(offer.id);
		setOffer(null);
	}

	return (
		<div className="flex flex-col gap-2" data-testid="connect-device">
			<h3 className="text-sm font-medium text-[var(--text-strong)]">{t("devices.connectTitle")}</h3>
			<p className="text-xs text-[var(--muted)] max-w-[640px]">{t("devices.connectHelp")}</p>
			{offer ? (
				<div className="flex flex-col items-start gap-2">
					<PairingCodeCard
						code={offer.code}
						qrSvg={offer.qr_svg}
						secondsLeft={secondsLeft}
						qrLabel={t("devices.qrLabel")}
						expiresLabel={t("devices.expiresIn")}
					/>
					{offer.link ? <code className="text-xs break-all text-[var(--muted)]">{offer.link}</code> : null}
					<button type="button" className="provider-btn provider-btn-sm provider-btn-secondary" onClick={cancel}>
						{t("devices.cancel")}
					</button>
				</div>
			) : (
				<div>
					<button type="button" className="provider-btn provider-btn-sm" disabled={busy} onClick={start}>
						{t("devices.connectButton")}
					</button>
				</div>
			)}
			{connected ? (
				<p className="text-xs text-[var(--ok,var(--text))]" role="status">
					{t("devices.connected", { name: connected.name })}
				</p>
			) : null}
			{error ? <p className="text-xs text-[var(--error)]">{error}</p> : null}
		</div>
	);
}
