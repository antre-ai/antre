// Creates or edits a webhook.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { ModelAccountSelect } from "../../components/AccountSelect";
import { Button } from "../../components/ui/Button";
import { ComboboxField } from "../../components/ui/Combobox";
import { Dialog } from "../../components/ui/Dialog";
import { TextField } from "../../components/ui/Input";
import { FormMessage } from "../../components/ui/Notice";
import { SaveButton } from "../../components/ui/SaveButton";
import { SelectField, type SelectOption } from "../../components/ui/Select";
import { TextAreaField } from "../../components/ui/Textarea";
import * as gon from "../../gon";
import { parseAgentsListPayload, sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { models as modelsSig } from "../../stores/model-store";
import { loadWebhooks, profileLabel, profiles, type Webhook } from "./webhook-store";

const NAME_FIELD = "webhookName";

interface WebhookDraft {
	name: string;
	description: string;
	sourceProfile: string;
	authMode: string;
	secret: string;
	agent: string;
	model: string;
	account: string;
	sessionMode: string;
	promptSuffix: string;
}

function draftOf(webhook: Webhook | null): WebhookDraft {
	return {
		name: webhook?.name || "",
		description: webhook?.description || "",
		sourceProfile: webhook?.sourceProfile || "generic",
		authMode: webhook?.authMode || "static_header",
		secret: "",
		agent: webhook?.agentId || "",
		model: webhook?.model || "",
		// A deleted account counts as Automatic, so saving clears it.
		account: webhook?.accountRemovedLabel ? "" : webhook?.accountId || "",
		sessionMode: webhook?.sessionMode || "per_delivery",
		promptSuffix: webhook?.systemPromptSuffix || "",
	};
}

/** The keys are those the server reads for each mode. */
function authConfigOf(authMode: string, secret: string): Record<string, string> | null {
	if (!secret || authMode === "none") return null;
	if (authMode === "static_header") return { header: "X-Webhook-Secret", value: secret };
	if (authMode === "bearer" || authMode === "gitlab_token") return { token: secret };
	return { secret };
}

function paramsOf(draft: WebhookDraft, isEdit: boolean): Record<string, unknown> {
	const authConfig = authConfigOf(draft.authMode, draft.secret.trim());
	return {
		name: draft.name.trim(),
		description: draft.description.trim() || null,
		agentId: draft.agent || null,
		model: draft.model || null,
		accountId: draft.account || null,
		systemPromptSuffix: draft.promptSuffix.trim() || null,
		authMode: draft.authMode,
		sessionMode: draft.sessionMode,
		// The server refuses to change it once the webhook exists.
		...(isEdit ? {} : { sourceProfile: draft.sourceProfile }),
		...(authConfig ? { authConfig } : {}),
	};
}

function authOptions(): SelectOption[] {
	return [
		{ value: "none", label: t("settings:webhooks.auth.none") },
		{ value: "static_header", label: t("settings:webhooks.auth.staticHeader") },
		{ value: "bearer", label: t("settings:webhooks.auth.bearer") },
		{ value: "github_hmac_sha256", label: "GitHub HMAC-SHA256" },
		{ value: "gitlab_token", label: t("settings:webhooks.auth.gitlab") },
		{ value: "stripe_webhook_signature", label: t("settings:webhooks.auth.stripe") },
		{ value: "linear_webhook_signature", label: t("settings:webhooks.auth.linear") },
		{ value: "pagerduty_v2_signature", label: t("settings:webhooks.auth.pagerduty") },
		{ value: "sentry_webhook_signature", label: t("settings:webhooks.auth.sentry") },
	];
}

function sessionOptions(): SelectOption[] {
	return [
		{ value: "per_delivery", label: t("settings:webhooks.session.perDelivery") },
		{ value: "per_entity", label: t("settings:webhooks.session.perEntity") },
		{ value: "named_session", label: t("settings:webhooks.session.named") },
	];
}

function agentOptions(): SelectOption[] {
	const parsed = parseAgentsListPayload(gon.get("agents") as Parameters<typeof parseAgentsListPayload>[0]);
	return (Array.isArray(parsed?.agents) ? parsed.agents : []).map((agent) => ({
		value: agent.id as string,
		label: (agent.name as string) || (agent.id as string),
	}));
}

interface WebhookDialogProps {
	/** Null for a new one. */
	webhook: Webhook | null;
	onClose: () => void;
}

export function WebhookDialog({ webhook, onClose }: WebhookDialogProps): VNode {
	const isEdit = !!webhook;
	const [draft, setDraft] = useState(() => draftOf(webhook));
	const [nameMissing, setNameMissing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	function change(patch: Partial<WebhookDraft>): void {
		setDraft((current) => ({ ...current, ...patch }));
	}

	function save(): void {
		setError(null);
		if (!draft.name.trim()) {
			setNameMissing(true);
			document.getElementById(NAME_FIELD)?.focus();
			return;
		}
		setSaving(true);
		const params = paramsOf(draft, isEdit);
		sendRpc(webhook ? "webhooks.update" : "webhooks.create", webhook ? { id: webhook.id, patch: params } : params).then(
			(res) => {
				setSaving(false);
				if (!res?.ok) {
					setError(res?.error?.message || t("settings:webhooks.saveFailed"));
					return;
				}
				onClose();
				loadWebhooks();
			},
		);
	}

	return (
		<Dialog
			open
			onClose={onClose}
			title={isEdit ? t("settings:webhooks.editTitle") : t("settings:webhooks.createTitle")}
			onSubmit={save}
			footer={
				<>
					<FormMessage error={error} />
					<Button onClick={onClose}>{t("settings:devices.cancel")}</Button>
					<SaveButton
						type="submit"
						saving={saving}
						label={isEdit ? t("settings:config.saveBtn") : t("settings:webhooks.createBtn")}
					/>
				</>
			}
		>
			<TextField
				id={NAME_FIELD}
				label={t("settings:webhooks.name")}
				error={nameMissing ? t("settings:webhooks.nameRequired") : undefined}
				placeholder={t("settings:webhooks.namePlaceholder")}
				value={draft.name}
				onInput={(name) => {
					change({ name });
					setNameMissing(false);
				}}
			/>
			<TextField
				label={t("settings:webhooks.description")}
				placeholder={t("settings:webhooks.descriptionPlaceholder")}
				value={draft.description}
				onInput={(description) => change({ description })}
			/>
			<SelectField
				label={isEdit ? t("settings:webhooks.sourceProfileReadOnly") : t("settings:webhooks.sourceProfile")}
				value={draft.sourceProfile}
				disabled={isEdit}
				onChange={(sourceProfile) => {
					const authMode = profiles.value.find((profile) => profile.id === sourceProfile)?.defaultAuthMode;
					change({ sourceProfile, ...(authMode ? { authMode } : {}) });
				}}
				options={profiles.value.map((profile) => ({ value: profile.id, label: profileLabel(profile) }))}
			/>
			<SelectField
				label={t("settings:webhooks.authMode")}
				value={draft.authMode}
				onChange={(authMode) => change({ authMode })}
				options={authOptions()}
			/>
			{draft.authMode === "none" ? null : (
				<TextField
					type="password"
					label={t("settings:webhooks.secret")}
					placeholder={t("settings:webhooks.secretPlaceholder")}
					value={draft.secret}
					onInput={(secret) => change({ secret })}
				/>
			)}
			<ComboboxField
				label={t("settings:identity.agent")}
				options={agentOptions()}
				value={draft.agent}
				onChange={(agent: string) => change({ agent })}
				emptyLabel={t("settings:webhooks.defaultAgent")}
				search={t("settings:webhooks.searchAgents")}
			/>
			<ModelAccountSelect
				label={t("settings:voice.modelFieldLabel")}
				models={modelsSig.value}
				model={draft.model}
				account={draft.account}
				deletedAccount={webhook?.accountRemovedLabel}
				onChange={(model, account) => change({ model, account })}
				accountFieldId="webhookAccount"
			/>
			<SelectField
				label={t("settings:webhooks.sessionMode")}
				value={draft.sessionMode}
				onChange={(sessionMode) => change({ sessionMode })}
				options={sessionOptions()}
			/>
			<TextAreaField
				label={t("settings:webhooks.promptSuffix")}
				placeholder={t("settings:webhooks.promptSuffixPlaceholder")}
				value={draft.promptSuffix}
				onInput={(promptSuffix) => change({ promptSuffix })}
				mono
			/>
		</Dialog>
	);
}
