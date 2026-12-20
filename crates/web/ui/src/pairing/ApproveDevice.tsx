// ── Settings: approve a device that shows its own code ──────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { Actions, Card } from "../components/ui/Card";
import { Field } from "../components/ui/Field";
import { useFormErrors } from "../components/ui/form-errors";
import { Input } from "../components/ui/Input";
import { focusNext } from "../components/ui/kept-focus";
import { FormMessage, Notice } from "../components/ui/Notice";
import { Section } from "../components/ui/Page";
import { useTranslation } from "../i18n";
import { type DeviceView, PairingError, pairingApi, pairingFailureText, type RequestDetails } from "./api";

/** The `code` of the form, as `useFormErrors` names it. */
const CODE_ID = "approve-code";
const DETAILS_ID = "approve-details";

interface ApproveDeviceProps {
	initialCode: string;
	onApproved: (device: DeviceView) => void;
}

export function ApproveDevice({ initialCode, onApproved }: ApproveDeviceProps): VNode {
	const { t } = useTranslation("settings");
	const [code, setCode] = useState(initialCode);
	const [details, setDetails] = useState<RequestDetails | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const errors = useFormErrors("approve");
	const [busy, setBusy] = useState<"check" | "approve" | "deny" | null>(null);

	function failureText(failure: unknown): string {
		if (failure instanceof PairingError && failure.status === 404) return t("devices.noSuchRequest");
		return pairingFailureText(failure);
	}

	function inspect(event?: Event): void {
		event?.preventDefault();
		setMessage(null);
		if (!errors.accept({ code: code.trim() ? null : t("login:pairing.codeMissing") })) return;
		setBusy("check");
		pairingApi
			.inspectRequest(code)
			.then((found) => {
				setDetails(found);
				if (event) focusNext(`#${DETAILS_ID}`);
			})
			.catch((failure: unknown) => {
				setDetails(null);
				errors.refuse(failureText(failure));
			})
			.finally(() => setBusy(null));
	}

	useEffect(() => {
		if (initialCode) inspect();
	}, []);

	function decide(approve: boolean): void {
		setBusy(approve ? "approve" : "deny");
		const call = approve ? pairingApi.approveRequest(code) : pairingApi.denyRequest(code);
		call
			.then(({ device }) => {
				setDetails(null);
				setCode("");
				focusNext(`#${CODE_ID}`);
				setMessage(approve ? t("devices.approved", { name: device.name }) : t("devices.denied", { name: device.name }));
				if (approve) onApproved(device);
			})
			.catch((failure: unknown) => errors.refuse(failureText(failure)))
			.finally(() => setBusy(null));
	}

	return (
		<Section title={t("devices.approveTitle")} hint={t("devices.approveHelp")} data-testid="approve-device">
			{details ? (
				<Card
					id={DETAILS_ID}
					aria-label={details.device.name}
					className="max-w-[480px]"
					title={details.device.name}
					meta={
						<>
							{t(`devices.kind.${details.device.kind}`)} · {details.address} ·{" "}
							{t("devices.requestedAgo", { seconds: details.age_seconds })}
						</>
					}
					footer={
						<>
							<Button busy={busy === "deny"} disabled={busy === "approve"} onClick={() => decide(false)}>
								{t("devices.deny")}
							</Button>
							<Button
								variant="primary"
								busy={busy === "approve"}
								disabled={busy === "deny"}
								onClick={() => decide(true)}
							>
								{t("devices.approve")}
							</Button>
						</>
					}
				>
					<Notice tone="warn">{t("devices.approveWarning")}</Notice>
				</Card>
			) : (
				<form noValidate onSubmit={inspect}>
					<Field {...errors.field("code")} required label={t("devices.code")}>
						<Actions>
							<Input
								mono
								className="max-w-[160px] uppercase"
								placeholder="XXXX-XXXX"
								value={code}
								spellcheck={false}
								onInput={setCode}
							/>
							<Button type="submit" busy={busy === "check"}>
								{t("devices.check")}
							</Button>
						</Actions>
					</Field>
				</form>
			)}
			<FormMessage error={errors.refusal} success={message} />
		</Section>
	);
}
