// ── Settings: approve a device that shows its own code ──────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../i18n";
import { targetValue } from "../typed-events";
import { type DeviceView, PairingError, pairingApi, type RequestDetails } from "./api";

interface ApproveDeviceProps {
	initialCode: string;
	onApproved: (device: DeviceView) => void;
}

export function ApproveDevice({ initialCode, onApproved }: ApproveDeviceProps): VNode {
	const { t } = useTranslation("settings");
	const [code, setCode] = useState(initialCode);
	const [details, setDetails] = useState<RequestDetails | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	function failureText(failure: unknown): string {
		if (failure instanceof PairingError && failure.status === 404) return t("devices.noSuchRequest");
		return failure instanceof Error ? failure.message : String(failure);
	}

	function inspect(event?: Event): void {
		event?.preventDefault();
		setError(null);
		setMessage(null);
		setBusy(true);
		pairingApi
			.inspectRequest(code)
			.then(setDetails)
			.catch((failure: unknown) => {
				setDetails(null);
				setError(failureText(failure));
			})
			.finally(() => setBusy(false));
	}

	useEffect(() => {
		if (initialCode) inspect();
	}, []);

	function decide(approve: boolean): void {
		setBusy(true);
		const call = approve ? pairingApi.approveRequest(code) : pairingApi.denyRequest(code);
		call
			.then(({ device }) => {
				setDetails(null);
				setCode("");
				setMessage(approve ? t("devices.approved", { name: device.name }) : t("devices.denied", { name: device.name }));
				if (approve) onApproved(device);
			})
			.catch((failure: unknown) => setError(failureText(failure)))
			.finally(() => setBusy(false));
	}

	return (
		<div className="flex flex-col gap-2" data-testid="approve-device">
			<h3 className="text-sm font-medium text-[var(--text-strong)]">{t("devices.approveTitle")}</h3>
			<p className="text-xs text-[var(--muted)] max-w-[640px]">{t("devices.approveHelp")}</p>
			{details ? (
				<div className="flex flex-col gap-2 border border-[var(--border)] rounded-md p-3 max-w-[480px]">
					<div className="text-sm text-[var(--text-strong)]">{details.device.name}</div>
					<div className="text-xs text-[var(--muted)]">
						{t(`devices.kind.${details.device.kind}`)} · {details.address} ·{" "}
						{t("devices.requestedAgo", { seconds: details.age_seconds })}
					</div>
					<p className="text-xs text-[var(--warn,var(--muted))]">{t("devices.approveWarning")}</p>
					<div className="flex gap-2">
						<button type="button" className="provider-btn provider-btn-sm" disabled={busy} onClick={() => decide(true)}>
							{t("devices.approve")}
						</button>
						<button
							type="button"
							className="provider-btn provider-btn-sm provider-btn-danger"
							disabled={busy}
							onClick={() => decide(false)}
						>
							{t("devices.deny")}
						</button>
					</div>
				</div>
			) : (
				<form onSubmit={inspect} className="flex gap-2 items-center">
					<label htmlFor="approve-code" className="sr-only">
						{t("devices.code")}
					</label>
					<input
						id="approve-code"
						type="text"
						className="provider-key-input font-mono tracking-widest uppercase w-[160px]"
						placeholder="XXXX-XXXX"
						value={code}
						spellcheck={false}
						onInput={(event) => setCode(targetValue(event))}
					/>
					<button type="submit" className="provider-btn provider-btn-sm" disabled={busy || !code.trim()}>
						{t("devices.check")}
					</button>
				</form>
			)}
			{message ? (
				<p className="text-xs text-[var(--text)]" role="status">
					{message}
				</p>
			) : null}
			{error ? <p className="text-xs text-[var(--error)]">{error}</p> : null}
		</div>
	);
}
