// ── Login page: sign this device in with a pairing code ─────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { AuthCard } from "../auth-card";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { useFormErrors } from "../components/ui/form-errors";
import { Input, TextField } from "../components/ui/Input";
import { focusNext } from "../components/ui/kept-focus";
import { Notice } from "../components/ui/Notice";
import { Loading } from "../components/ui/States";
import { TabBar, TabPanel } from "../components/ui/Tabs";
import { t } from "../i18n";
import {
	type DeviceView,
	PairingError,
	type PairingRequest,
	POLL_INTERVAL_MS,
	pairingApi,
	pairingFailureText,
	useCountdown,
} from "./api";
import { PairingCodeCard } from "./PairingQr";

type Mode = "enter" | "show";

const SHOW_CODE_ID = "pair-show-code";

interface PairThisDeviceProps {
	initialCode: string;
	initialDevice: DeviceView;
	onBack: () => void;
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
	const errors = useFormErrors("pair");
	const [request, setRequest] = useState<PairingRequest | null>(null);
	const [startedAt, setStartedAt] = useState<number | null>(null);
	const secondsLeft = useCountdown(request?.expires_in ?? null, startedAt);
	const device: DeviceView = { name: deviceName.trim(), kind: initialDevice.kind };

	useRequestPolling(request, (ending) => {
		setRequest(null);
		focusNext(`#${SHOW_CODE_ID}`);
		errors.refuse(ending === "denied" ? t("login:pairing.denied") : t("login:pairing.expired"));
	});

	const nameError = device.name ? null : t("login:pairing.nameMissing");

	function onRedeem(event: Event): void {
		event.preventDefault();
		if (busy) return;
		const complete = errors.accept({
			"device-name": nameError,
			code: code.trim() ? null : t("login:pairing.codeMissing"),
		});
		if (!complete) return;
		setBusy(true);
		pairingApi
			.redeemOffer(code, device)
			.then((ticket) => {
				window.location.href = ticket.redeem_path;
			})
			.catch((failure: unknown) => {
				if (failure instanceof PairingError && failure.status === 401)
					errors.accept({ code: t("login:pairing.invalidCode") });
				else errors.refuse(pairingFailureText(failure));
				setBusy(false);
			});
	}

	function onShowCode(): void {
		if (!errors.accept({ "device-name": nameError })) return;
		setBusy(true);
		pairingApi
			.createRequest(device)
			.then((created) => {
				setRequest(created);
				setStartedAt(Date.now());
			})
			.catch((failure: unknown) => errors.refuse(pairingFailureText(failure)))
			.finally(() => setBusy(false));
	}

	function onModeChange(next: Mode): void {
		setMode(next);
		errors.clear();
	}

	return (
		<AuthCard title={t("login:pairing.title")} subtitle={t("login:pairing.subtitle")} data-testid="pair-this-device">
			<TextField
				{...errors.field("device-name")}
				required
				label={t("login:pairing.deviceName")}
				value={deviceName}
				maxLength={64}
				disabled={request !== null}
				error={nameError}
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
					<form noValidate onSubmit={onRedeem} className="flex flex-col gap-4">
						<p className="an-type-small text-ink-muted">{t("login:pairing.enterHelp")}</p>
						<Field {...errors.field("code")} required label={t("login:pairing.code")}>
							<Input
								mono
								className="uppercase"
								value={code}
								placeholder="XXXX-XXXX"
								autoComplete="one-time-code"
								autoCapitalize="characters"
								spellcheck={false}
								onInput={setCode}
								focusOnMount
							/>
						</Field>
						<Button type="submit" variant="primary" size="lg" block busy={busy}>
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
						<Button id={SHOW_CODE_ID} variant="primary" size="lg" block busy={busy} onClick={onShowCode}>
							{t("login:pairing.showCode")}
						</Button>
					</>
				)}
			</TabPanel>
			{errors.refusal ? <Notice tone="error">{errors.refusal}</Notice> : null}
			<Button size="lg" block onClick={onBack}>
				{t("login:pairing.back")}
			</Button>
		</AuthCard>
	);
}
