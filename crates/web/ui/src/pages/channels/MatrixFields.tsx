// The fields of a Matrix channel, the same when it is added and when it is changed.

import type { Signal } from "@preact/signals";
import type { VNode } from "preact";
import {
	matrixOwnershipModeGuidance,
	normalizeMatrixAuthMode,
	normalizeMatrixOwnershipMode,
} from "../../channel-utils";
import { RichText } from "../../components/RichText";
import { Checkbox } from "../../components/ui/Checkbox";
import { Disclosure } from "../../components/ui/Disclosure";
import { Notice } from "../../components/ui/Notice";
import { SelectField } from "../../components/ui/Select";
import { t } from "../../i18n";
import { ChoiceField, DraftField } from "./ChannelFields";

interface MatrixOwnershipFieldProps {
	authMode: string;
	ownership: Signal<string>;
}

/** With an access token, the account always stays in the hands of its user. */
export function MatrixOwnershipField({ authMode, ownership }: MatrixOwnershipFieldProps): VNode {
	if (normalizeMatrixAuthMode(authMode) === "access_token") {
		return <p className="text-xs text-ink-muted">{matrixOwnershipModeGuidance(authMode, "user_managed")}</p>;
	}
	return (
		<Checkbox
			label={t("channels:matrix.ownAccount")}
			hint={matrixOwnershipModeGuidance(authMode, ownership.value)}
			checked={normalizeMatrixOwnershipMode(ownership.value) === "antre_owned"}
			onChange={(owned) => {
				ownership.value = owned ? "antre_owned" : "user_managed";
			}}
		/>
	);
}

interface MatrixAutoJoinFieldProps {
	policy: Signal<string>;
}

export function MatrixAutoJoinField({ policy }: MatrixAutoJoinFieldProps): VNode {
	return (
		<ChoiceField
			label={t("channels:matrix.autoJoin")}
			data-field="autoJoin"
			choice={policy}
			options={[
				{ value: "always", label: t("channels:matrix.autoJoinAlways") },
				{ value: "allowlist", label: t("channels:matrix.autoJoinAllowlist") },
				{ value: "off", label: t("channels:matrix.autoJoinOff") },
			]}
		/>
	);
}

/** What an access token cannot do, under the choice of how to sign in. */
export function MatrixEncryptionNotice(): VNode {
	return (
		<Notice tone="info" title={t("channels:matrix.encryptedNeedsOidc")}>
			<MatrixEncryptionDetails />
		</Notice>
	);
}

/** Also shown by the first-time setup, under its own title. */
export function MatrixEncryptionDetails(): VNode {
	return (
		<Disclosure label={t("channels:matrix.encryptionMore")}>
			<p>{t("channels:matrix.encryptionWhy")}</p>
			<p>
				<RichText text={t("channels:matrix.encryptionVerify")} />
			</p>
		</Disclosure>
	);
}

interface MatrixPinFieldsProps {
	selfApproval: Signal<boolean>;
	cooldown: Signal<string>;
}

export function MatrixPinFields({ selfApproval, cooldown }: MatrixPinFieldsProps): VNode {
	return (
		<>
			<SelectField
				label={t("channels:matrix.unknownDm")}
				data-field="otpSelfApproval"
				value={selfApproval.value ? "on" : "off"}
				onChange={(answer) => {
					selfApproval.value = answer !== "off";
				}}
				options={[
					{ value: "on", label: t("channels:matrix.pinOn") },
					{ value: "off", label: t("channels:matrix.pinOff") },
				]}
			/>
			<DraftField
				label={t("channels:matrix.pinCooldown")}
				hint={t("channels:matrix.pinHint")}
				data-field="otpCooldown"
				type="number"
				min={1}
				step={1}
				draft={cooldown}
			/>
		</>
	);
}
