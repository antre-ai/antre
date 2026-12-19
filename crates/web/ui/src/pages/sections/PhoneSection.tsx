// ── Phone section (Settings > Phone) ─────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Switch } from "../../components/ui/Checkbox";
import { Dialog } from "../../components/ui/Dialog";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { IconButton } from "../../components/ui/IconButton";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage } from "../../components/ui/Notice";
import { EmptyState, Loading } from "../../components/ui/States";
import { t } from "../../i18n";
import {
	fetchPhoneProviders,
	type PhoneProviderData,
	type PhoneProviders,
	removePhoneKey,
	savePhoneKey,
	savePhoneSettings,
	togglePhoneProvider,
} from "../../phone-utils";
import { serverText } from "../../server-text";
import { connected } from "../../signals";
import { showToast } from "../../ui";
import type { RpcResponse } from "./_shared";
import { SettingsSectionPage } from "./SettingsSectionPage";

export function PhoneSection(): VNode {
	const [providers, setProviders] = useState<PhoneProviderData[]>([]);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [configuring, setConfiguring] = useState<PhoneProviderData | null>(null);

	function fetchStatus(silent?: boolean): void {
		if (!silent) setLoading(true);
		fetchPhoneProviders()
			.then((r: unknown) => {
				const res = r as RpcResponse;
				if (res?.ok) {
					const data = res.payload as PhoneProviders;
					setProviders(data?.providers || []);
				}
			})
			.catch(() => undefined)
			.finally(() => {
				if (!silent) setLoading(false);
			});
	}

	useEffect(() => {
		if (connected.value) fetchStatus();
	}, [connected.value]);

	/** Runs one action on a provider: a toast when it worked, a message on the page when it did not. */
	function runOnProvider(provider: PhoneProviderData, request: Promise<unknown>, done: string, failed: string): void {
		setError(null);
		setSaving(provider.id);
		request
			.then((r: unknown) => {
				const res = r as RpcResponse;
				if (res?.ok) {
					showToast(done, "success");
					fetchStatus(true);
				} else {
					setError((res?.error as { message?: string })?.message || failed);
				}
			})
			.catch((e: Error) => setError(e.message))
			.finally(() => setSaving(null));
	}

	function onToggle(provider: PhoneProviderData, enabled: boolean): void {
		runOnProvider(
			provider,
			togglePhoneProvider(provider.id, enabled),
			t(enabled ? "settings:voice.providerEnabled" : "settings:voice.providerDisabled", { name: provider.name }),
			t("common:errors.toggleProviderFailed"),
		);
	}

	function onRemoveKey(provider: PhoneProviderData): void {
		runOnProvider(
			provider,
			removePhoneKey(provider.id),
			t("settings:phone.credentialsRemoved", { name: provider.name }),
			t("common:errors.removeKeyFailed"),
		);
	}

	return (
		<SettingsSectionPage
			title={t("settings:nav.items.phone")}
			subtitle={<RichText text={t("settings:phone.description")} />}
		>
			{error ? <FormMessage error={error} /> : null}
			{loading ? (
				<Loading block label={t("settings:phone.loadingProviders")} />
			) : providers.length > 0 ? (
				<List>
					{providers.map((provider) => (
						<PhoneProviderRow
							key={provider.id}
							provider={provider}
							saving={saving === provider.id}
							onToggle={(enabled) => onToggle(provider, enabled)}
							onConfigure={() => setConfiguring(provider)}
							onRemoveKey={() => onRemoveKey(provider)}
						/>
					))}
				</List>
			) : (
				<EmptyState compact title={t("settings:phone.noProviders")} />
			)}
			{configuring ? (
				<PhoneConfigDialog
					provider={configuring}
					onClose={() => setConfiguring(null)}
					onSaved={() => {
						setConfiguring(null);
						fetchStatus(true);
					}}
				/>
			) : null}
		</SettingsSectionPage>
	);
}

// ── Provider row ───────────────────────────────────────────

interface PhoneProviderRowProps {
	provider: PhoneProviderData;
	saving: boolean;
	onToggle: (enabled: boolean) => void;
	onConfigure: () => void;
	onRemoveKey: () => void;
}

function PhoneProviderRow({ provider, saving, onToggle, onConfigure, onRemoveKey }: PhoneProviderRowProps): VNode {
	const configured = provider.available;
	const fromNumber = provider.settings?.from_number;

	return (
		<ListRow
			leading="phone"
			title={<span>{provider.name}</span>}
			badges={provider.category ? <Badge outline>{provider.category}</Badge> : null}
			meta={
				<>
					{provider.description ? (
						<div>{serverText(`settings:phoneProviders.${provider.id}.description`, provider.description)}</div>
					) : null}
					{fromNumber ? (
						<div>
							{t("settings:phone.numberLabel")} <span className="font-code text-ink">{fromNumber}</span>
						</div>
					) : null}
				</>
			}
			actions={
				<>
					<Button size="sm" onClick={onConfigure}>
						{configured ? t("common:actions.configure") : t("settings:phone.setupCredentials")}
					</Button>
					{configured ? (
						<>
							<IconButton
								icon="trash"
								tone="danger"
								label={t("common:actions.remove")}
								disabled={saving}
								onClick={onRemoveKey}
							/>
							<Switch label={provider.name} hideLabel checked={!!provider.enabled} busy={saving} onChange={onToggle} />
						</>
					) : null}
				</>
			}
		/>
	);
}

// ── Config dialog ─────────────────────────────────────────

interface PhoneConfigDialogProps {
	provider: PhoneProviderData;
	onClose: () => void;
	onSaved: () => void;
}

function PhoneConfigDialog({ provider, onClose, onSaved }: PhoneConfigDialogProps): VNode {
	const credentialFields = phoneCredentialFields(provider);
	const [primaryCredential, setPrimaryCredential] = useState("");
	const [secondaryCredential, setSecondaryCredential] = useState("");
	const [fromNumber, setFromNumber] = useState(provider.settings?.from_number || "");
	const [webhookUrl, setWebhookUrl] = useState(provider.settings?.webhook_url || "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [numberError, setNumberError] = useState<string | null>(null);

	function onSubmit(): void {
		// If credentials are provided, save them. Otherwise just save settings.
		const hasCredentials = primaryCredential.trim() && secondaryCredential.trim();

		setError(null);
		if (fromNumber.trim() && !fromNumber.trim().startsWith("+")) {
			setNumberError(t("settings:phone.e164"));
			return;
		}

		setNumberError(null);
		setSaving(true);

		const opts = {
			from_number: fromNumber.trim(),
			webhook_url: webhookUrl.trim(),
		};

		const promise = hasCredentials
			? savePhoneKey(provider.id, primaryCredential.trim(), secondaryCredential.trim(), opts)
			: savePhoneSettings(provider.id, opts);

		promise
			.then((r: unknown) => {
				setSaving(false);
				const res = r as RpcResponse;
				if (res?.ok) {
					onSaved();
				} else {
					setError((res?.error as { message?: string })?.message || t("common:errors.saveFailedDot"));
				}
			})
			.catch((e: Error) => {
				setSaving(false);
				setError(e.message);
			});
	}

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={onSubmit}
			title={t("settings:phone.configureNamed", { name: provider.name })}
			subtitle={provider.hint ? serverText(`settings:phoneProviders.${provider.id}.hint`, provider.hint) : undefined}
			footer={
				<>
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<Button type="submit" variant="primary" busy={saving}>
						{saving ? t("common:actions.saving") : t("common:actions.save")}
					</Button>
				</>
			}
		>
			<div className="flex min-w-0 flex-col gap-4">
				{provider.keyUrl ? (
					<p className="m-0 text-xs text-ink-muted">
						<RichText
							text={t("settings:phone.credentialsFrom", { label: provider.keyUrlLabel || provider.keyUrl })}
							tags={{
								link: (children, key) => (
									<ExternalLink key={key} href={provider.keyUrl as string}>
										{children}
									</ExternalLink>
								),
							}}
						/>
					</p>
				) : null}
				<TextField
					id="phone-primary-credential"
					label={credentialFields.primaryLabel}
					type={credentialFields.primaryIsSecret ? "password" : "text"}
					mono
					autoComplete="off"
					placeholder={credentialFields.primaryPlaceholder}
					value={primaryCredential}
					onInput={setPrimaryCredential}
				/>
				<TextField
					id="phone-secondary-credential"
					label={credentialFields.secondaryLabel}
					type={credentialFields.secondaryIsSecret ? "password" : "text"}
					mono
					autoComplete="off"
					placeholder={credentialFields.secondaryPlaceholder}
					value={secondaryCredential}
					onInput={setSecondaryCredential}
				/>
				<TextField
					id="phone-from-number"
					label={t("settings:phone.phoneNumber")}
					placeholder="+15551234567"
					value={fromNumber}
					onInput={setFromNumber}
					error={numberError}
				/>
				<TextField
					id="phone-webhook-url"
					label={t("settings:phone.webhookUrl")}
					hint={t("settings:phone.webhookUrlHint")}
					placeholder="https://your-domain.com"
					value={webhookUrl}
					onInput={setWebhookUrl}
				/>
				{error ? <FormMessage error={error} /> : null}
			</div>
		</Dialog>
	);
}

interface PhoneCredentialFields {
	primaryLabel: string;
	primaryPlaceholder: string;
	primaryIsSecret: boolean;
	secondaryLabel: string;
	secondaryPlaceholder: string;
	secondaryIsSecret: boolean;
}

function phoneCredentialFields(provider: PhoneProviderData): PhoneCredentialFields {
	switch (provider.id) {
		case "telnyx":
			return {
				primaryLabel: t("settings:phone.apiKey"),
				primaryPlaceholder: provider.keyPlaceholder || "KEY_...",
				primaryIsSecret: true,
				secondaryLabel: t("settings:phone.connectionId"),
				secondaryPlaceholder: t("settings:phone.connectionIdPlaceholder"),
				secondaryIsSecret: false,
			};
		case "plivo":
			return {
				primaryLabel: "Auth ID",
				primaryPlaceholder: provider.keyPlaceholder || "MA...",
				primaryIsSecret: false,
				secondaryLabel: t("settings:phone.authToken"),
				secondaryPlaceholder: t("settings:phone.authToken"),
				secondaryIsSecret: true,
			};
		default:
			return {
				primaryLabel: "Account SID",
				primaryPlaceholder: provider.keyPlaceholder || "AC...",
				primaryIsSecret: false,
				secondaryLabel: t("settings:phone.authToken"),
				secondaryPlaceholder: t("settings:phone.authToken"),
				secondaryIsSecret: true,
			};
	}
}
