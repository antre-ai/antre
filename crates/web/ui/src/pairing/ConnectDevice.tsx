// ── Settings: show a code a new device can type or scan ─────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { CopyField } from "../components/ui/CopyButton";
import { FormMessage } from "../components/ui/Notice";
import { Section } from "../components/ui/Page";
import { useTranslation } from "../i18n";
import { useNextFocus } from "../next-focus";
import {
	type DeviceView,
	type PairingOffer,
	POLL_INTERVAL_MS,
	pairingApi,
	pairingFailureText,
	useCountdown,
} from "./api";
import { PairingCodeCard } from "./PairingQr";

const START_ID = "connect-device-start";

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
	const focusNext = useNextFocus();

	function closeOffer(): void {
		setOffer(null);
		focusNext(START_ID);
	}

	useEffect(() => {
		if (!offer) return undefined;
		let stopped = false;
		const timer = setInterval(() => {
			pairingApi
				.offerStatus(offer.id)
				.then((status) => {
					if (stopped) return;
					if (status.status === "used") {
						closeOffer();
						setConnected(status.device);
						onConnected(status.device);
					} else if (status.status === "gone") {
						closeOffer();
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
			.catch((failure: unknown) => setError(pairingFailureText(failure)))
			.finally(() => setBusy(false));
	}

	function cancel(): void {
		if (offer) pairingApi.cancelOffer(offer.id);
		closeOffer();
	}

	return (
		<Section title={t("devices.connectTitle")} hint={t("devices.connectHelp")} data-testid="connect-device">
			{offer ? (
				<div className="flex max-w-[480px] flex-col items-center gap-3">
					<PairingCodeCard
						code={offer.code}
						qrSvg={offer.qr_svg}
						secondsLeft={secondsLeft}
						qrLabel={t("devices.qrLabel")}
						expiresLabel={t("devices.expiresIn")}
					/>
					{offer.link ? <CopyField label={t("devices.link")} value={offer.link} /> : null}
					<Button onClick={cancel}>{t("devices.cancel")}</Button>
				</div>
			) : (
				<Button id={START_ID} variant="primary" className="self-start" busy={busy} onClick={start}>
					{t("devices.connectButton")}
				</Button>
			)}
			<FormMessage error={error} success={connected ? t("devices.connected", { name: connected.name }) : null} />
		</Section>
	);
}
