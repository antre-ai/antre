// ── Login page: sign this device in with a pairing code ─────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { TabBar } from "../components/forms";
import { t } from "../i18n";
import { targetValue } from "../typed-events";
import { type DeviceView, PairingError, type PairingRequest, POLL_INTERVAL_MS, pairingApi, useCountdown } from "./api";
import { PairingCodeCard } from "./PairingQr";

type Mode = "enter" | "show";

interface PairThisDeviceProps {
	initialCode: string;
	initialDevice: DeviceView;
	onBack: () => void;
}

function failureMessage(error: unknown): string {
	if (error instanceof PairingError) {
		if (error.status === 401) return t("login:pairing.invalidCode");
		if (error.status === 429) return t("login:pairing.tooManyAttempts");
		if (error.code === "PAIRING_UNAVAILABLE") return t("login:pairing.unavailable");
		return error.message;
	}
	return error instanceof Error ? error.message : String(error);
}

/** Poll the request until it is approved (then sign in) or ends. */
function useRequestPolling(request: PairingRequest | null, onEnded: (ending: "denied" | "gone") => void): void {
	useEffect(() => {
		if (!request) return undefined;
		let stopped = false;
		const timer = setInterval(() => {
			pairingApi
				.pollRequest(request.poll_token)
				.then((status) => {
					if (stopped || status.status === "pending") return;
					stopped = true;
					if (status.status === "approved") {
						window.location.href = status.redeem_path;
					} else {
						onEnded(status.status);
					}
				})
				.catch(() => undefined);
		}, POLL_INTERVAL_MS);
		return () => {
			stopped = true;
			clearInterval(timer);
		};
	}, [request]);
}

export function PairThisDevice({ initialCode, initialDevice, onBack }: PairThisDeviceProps): VNode {
	const [mode, setMode] = useState<Mode>("enter");
	const [deviceName, setDeviceName] = useState(initialDevice.name);
	const [code, setCode] = useState(initialCode);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [request, setRequest] = useState<PairingRequest | null>(null);
	const [startedAt, setStartedAt] = useState<number | null>(null);
	const secondsLeft = useCountdown(request?.expires_in ?? null, startedAt);
	const device: DeviceView = { name: deviceName.trim(), kind: initialDevice.kind };

	useRequestPolling(request, (ending) => {
		setRequest(null);
		setError(ending === "denied" ? t("login:pairing.denied") : t("login:pairing.expired"));
	});

	function onRedeem(event: Event): void {
		event.preventDefault();
		setError(null);
		setBusy(true);
		pairingApi
			.redeemOffer(code, device)
			.then((ticket) => {
				window.location.href = ticket.redeem_path;
			})
			.catch((failure: unknown) => {
				setError(failureMessage(failure));
				setBusy(false);
			});
	}

	function onShowCode(): void {
		setError(null);
		setBusy(true);
		pairingApi
			.createRequest(device)
			.then((created) => {
				setRequest(created);
				setStartedAt(Date.now());
			})
			.catch((failure: unknown) => setError(failureMessage(failure)))
			.finally(() => setBusy(false));
	}

	function onModeChange(next: string): void {
		setMode(next === "show" ? "show" : "enter");
		setError(null);
	}

	const nameMissing = device.name.length === 0;

	return (
		<div className="auth-card" data-testid="pair-this-device">
			<h1 className="auth-title">{t("login:pairing.title")}</h1>
			<p className="auth-subtitle">{t("login:pairing.subtitle")}</p>
			<div className="flex flex-col gap-3">
				<div>
					<label htmlFor="pair-device-name" className="text-xs text-[var(--muted)] mb-1 block">
						{t("login:pairing.deviceName")}
					</label>
					<input
						id="pair-device-name"
						type="text"
						className="provider-key-input w-full"
						value={deviceName}
						maxLength={64}
						disabled={request !== null}
						onInput={(event) => setDeviceName(targetValue(event))}
					/>
				</div>
				<TabBar
					tabs={[
						{ id: "enter", label: t("login:pairing.enterTab") },
						{ id: "show", label: t("login:pairing.showTab") },
					]}
					active={mode}
					onChange={onModeChange}
				/>
				{mode === "enter" ? (
					<form onSubmit={onRedeem} className="flex flex-col gap-3">
						<p className="text-xs text-[var(--muted)]">{t("login:pairing.enterHelp")}</p>
						<label htmlFor="pair-code" className="sr-only">
							{t("login:pairing.code")}
						</label>
						<input
							id="pair-code"
							type="text"
							className="provider-key-input w-full font-mono tracking-widest uppercase"
							value={code}
							placeholder="XXXX-XXXX"
							autoComplete="one-time-code"
							autoCapitalize="characters"
							spellcheck={false}
							onInput={(event) => setCode(targetValue(event))}
							autofocus
						/>
						<button type="submit" className="provider-btn w-full" disabled={busy || nameMissing || !code.trim()}>
							{busy ? t("login:pairing.connecting") : t("login:pairing.connect")}
						</button>
					</form>
				) : request ? (
					<div className="flex flex-col gap-2">
						<p className="text-xs text-[var(--muted)]">{t("login:pairing.showHelp")}</p>
						<PairingCodeCard
							code={request.code}
							qrSvg={request.qr_svg}
							secondsLeft={secondsLeft}
							qrLabel={t("login:pairing.qrLabel")}
							expiresLabel={t("login:pairing.expiresIn")}
						/>
						<p className="text-xs text-center text-[var(--muted)]">{t("login:pairing.waiting")}</p>
					</div>
				) : (
					<div className="flex flex-col gap-3">
						<p className="text-xs text-[var(--muted)]">{t("login:pairing.showIntro")}</p>
						<button type="button" className="provider-btn w-full" disabled={busy || nameMissing} onClick={onShowCode}>
							{t("login:pairing.showCode")}
						</button>
					</div>
				)}
				{error ? <p className="auth-error">{error}</p> : null}
				<button type="button" className="provider-btn provider-btn-secondary w-full" onClick={onBack}>
					{t("login:pairing.back")}
				</button>
			</div>
		</div>
	);
}
