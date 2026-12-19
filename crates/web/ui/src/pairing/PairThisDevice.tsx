// ── Login page: sign this device in with a pairing code ─────

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { AuthCard } from "../auth-card";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { Input, TextField } from "../components/ui/Input";
import { Notice } from "../components/ui/Notice";
import { Loading } from "../components/ui/States";
import { TabBar, TabPanel } from "../components/ui/Tabs";
import { focusToRetype } from "../focus-to-retype";
import { t } from "../i18n";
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
	const [codeError, setCodeError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [request, setRequest] = useState<PairingRequest | null>(null);
	const [startedAt, setStartedAt] = useState<number | null>(null);
	const secondsLeft = useCountdown(request?.expires_in ?? null, startedAt);
	const codeFormRef = useRef<HTMLFormElement>(null);
	const device: DeviceView = { name: deviceName.trim(), kind: initialDevice.kind };

	useRequestPolling(request, (ending) => {
		setRequest(null);
		setError(ending === "denied" ? t("login:pairing.denied") : t("login:pairing.expired"));
	});

	useEffect(() => {
		if (codeError) focusToRetype(codeFormRef.current);
	}, [codeError]);

	function onCodeInput(value: string): void {
		setCode(value);
		setCodeError(null);
	}

	function onRedeem(event: Event): void {
		event.preventDefault();
		setError(null);
		setCodeError(null);
		setBusy(true);
		pairingApi
			.redeemOffer(code, device)
			.then((ticket) => {
				window.location.href = ticket.redeem_path;
			})
			.catch((failure: unknown) => {
				if (failure instanceof PairingError && failure.status === 401) setCodeError(t("login:pairing.invalidCode"));
				else setError(failureMessage(failure));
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

	function onModeChange(next: Mode): void {
		setMode(next);
		setError(null);
		setCodeError(null);
	}

	const nameMissing = device.name.length === 0;

	return (
		<AuthCard title={t("login:pairing.title")} subtitle={t("login:pairing.subtitle")} data-testid="pair-this-device">
			<TextField
				id="pair-device-name"
				label={t("login:pairing.deviceName")}
				value={deviceName}
				maxLength={64}
				disabled={request !== null}
				error={nameMissing ? t("login:pairing.nameMissing") : null}
				onInput={setDeviceName}
			/>
			<TabBar<Mode>
				label={t("login:pairing.title")}
				idBase="pair"
				tabs={[
					{ id: "enter", label: t("login:pairing.enterTab") },
					{ id: "show", label: t("login:pairing.showTab") },
				]}
				active={mode}
				onChange={onModeChange}
			/>
			<TabPanel idBase="pair" tab={mode} className="flex flex-col gap-4">
				{mode === "enter" ? (
					<form ref={codeFormRef} onSubmit={onRedeem} className="flex flex-col gap-4">
						<p className="an-type-small text-ink-muted">{t("login:pairing.enterHelp")}</p>
						<Field id="pair-code" label={t("login:pairing.code")} error={codeError}>
							<Input
								mono
								className="uppercase"
								value={code}
								placeholder="XXXX-XXXX"
								autoComplete="one-time-code"
								autoCapitalize="characters"
								spellcheck={false}
								onInput={onCodeInput}
								autofocus
							/>
						</Field>
						<Button type="submit" variant="primary" size="lg" block busy={busy} disabled={nameMissing || !code.trim()}>
							{busy ? t("login:pairing.connecting") : t("login:pairing.connect")}
						</Button>
					</form>
				) : request ? (
					<>
						<p className="an-type-small text-ink-muted">{t("login:pairing.showHelp")}</p>
						<PairingCodeCard
							code={request.code}
							qrSvg={request.qr_svg}
							secondsLeft={secondsLeft}
							qrLabel={t("login:pairing.qrLabel")}
							expiresLabel={t("login:pairing.expiresIn")}
						/>
						<Loading className="justify-center" label={t("login:pairing.waiting")} />
					</>
				) : (
					<>
						<p className="an-type-small text-ink-muted">{t("login:pairing.showIntro")}</p>
						<Button variant="primary" size="lg" block busy={busy} disabled={nameMissing} onClick={onShowCode}>
							{t("login:pairing.showCode")}
						</Button>
					</>
				)}
			</TabPanel>
			{error ? <Notice tone="error">{error}</Notice> : null}
			<Button size="lg" block onClick={onBack}>
				{t("login:pairing.back")}
			</Button>
		</AuthCard>
	);
}
