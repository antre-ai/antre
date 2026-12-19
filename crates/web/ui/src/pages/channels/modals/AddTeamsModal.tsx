// ── Add Microsoft Teams modal ────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect } from "preact/hooks";

import {
	addChannel,
	buildTeamsEndpoint,
	defaultTeamsBaseUrl,
	generateWebhookSecretHex,
	parseChannelConfigPatch,
	validateChannelFields,
} from "../../../channel-utils";
import { Button } from "../../../components/ui/Button";
import { CopyField } from "../../../components/ui/CopyButton";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Field } from "../../../components/ui/Field";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { showToast } from "../../../ui";
import {
	type ChannelConfig,
	ConnectionModeHint,
	loadChannels,
	showAddTeams,
	type TailscaleStatus,
} from "../../ChannelsPage";
import { ChannelDialog, GuideSteps, GuideText } from "../ChannelDialog";
import {
	AdvancedConfigPatchField,
	applyModelToConfig,
	DraftField,
	SecretField,
	SharedChannelFields,
} from "../ChannelFields";

const TUNNEL_LINKS = {
	ngrok: "https://ngrok.com/",
	cf: "https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/",
};

interface PublicUrlNoticeProps {
	status: TailscaleStatus | null;
	enabling: boolean;
	onEnableFunnel: () => void;
}

/** Teams only calls a public address: says whether this machine has one, and how to get it. */
function PublicUrlNotice({ status, enabling, onEnableFunnel }: PublicUrlNoticeProps): VNode {
	if (status?.mode === "funnel" && status.url) {
		return (
			<Notice tone="ok">
				{t("channels:teams.funnelActive")} <strong>{status.url}</strong>
			</Notice>
		);
	}
	const canEnable = !!(status?.installed && status.tailscale_up);
	return (
		<Notice
			tone="warn"
			title={t("channels:teams.publicUrlRequired")}
			actions={
				canEnable ? (
					<Button size="sm" busy={enabling} onClick={onEnableFunnel}>
						{enabling ? t("settings:notifications.enabling") : t("channels:teams.enableFunnel")}
					</Button>
				) : undefined
			}
		>
			<p>{t("channels:teams.webhookHttps")}</p>
			<p>
				<GuideText
					text={t(canEnable ? "channels:teams.tailscaleConnected" : "channels:teams.enableFunnelOr")}
					links={TUNNEL_LINKS}
				/>
			</p>
		</Notice>
	);
}

export function AddTeamsModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const mentionMode = useSignal("mention");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const passwordDraft = useSignal("");
	const webhookSecret = useSignal("");
	const baseUrlDraft = useSignal(defaultTeamsBaseUrl());
	const bootstrapEndpoint = useSignal("");
	const tsStatus = useSignal<TailscaleStatus | null>(null);
	const tsLoading = useSignal(true);
	const enablingFunnel = useSignal(false);
	const advancedConfigPatch = useSignal("");

	// Fetch Tailscale status on mount.
	useEffect(() => {
		fetch("/api/tailscale/status")
			.then((r) => (r.ok ? r.json() : null))
			.then((data: TailscaleStatus | null) => {
				tsStatus.value = data;
				tsLoading.value = false;
				if (data?.mode === "funnel" && data?.url) {
					baseUrlDraft.value = data.url.replace(/\/$/, "");
				}
			})
			.catch(() => {
				tsLoading.value = false;
			});
	}, []);

	function onEnableFunnel(): void {
		enablingFunnel.value = true;
		error.value = "";
		fetch("/api/tailscale/configure", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ mode: "funnel" }),
		})
			.then((r) => r.json())
			.then((data: TailscaleStatus & { ok?: boolean; error?: string }) => {
				enablingFunnel.value = false;
				if (data?.ok !== false && data?.url) {
					baseUrlDraft.value = data.url.replace(/\/$/, "");
					tsStatus.value = data;
					refreshBootstrapEndpoint();
				} else {
					error.value = data?.error || t("common:errors.funnelFailed");
				}
			})
			.catch((e: Error) => {
				enablingFunnel.value = false;
				error.value = t("channels:validation.tailscaleError", { error: e.message });
			});
	}

	function refreshBootstrapEndpoint(): void {
		if (!bootstrapEndpoint.value) return;
		bootstrapEndpoint.value = buildTeamsEndpoint(baseUrlDraft.value, accountDraft.value, webhookSecret.value);
	}

	function onBootstrapTeams(): void {
		const accountId = accountDraft.value.trim();
		if (!accountId) {
			error.value = t("channels:validation.appIdFirst");
			return;
		}
		let secret = webhookSecret.value.trim();
		if (!secret) {
			secret = generateWebhookSecretHex();
			webhookSecret.value = secret;
		}
		const endpoint = buildTeamsEndpoint(baseUrlDraft.value, accountId, secret);
		if (!endpoint) {
			error.value = t("channels:validation.publicUrl");
			return;
		}
		bootstrapEndpoint.value = endpoint;
		error.value = "";
		showToast(t("channels:teams.endpointGenerated"));
	}

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const credential = passwordDraft.value.trim();
		const v = validateChannelFields(ChannelType.MsTeams, accountId, credential);
		if (!v.valid) {
			error.value = v.error;
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfigPatch.value);
		if (!advancedPatch.ok) {
			error.value = advancedPatch.error;
			return;
		}
		error.value = "";
		saving.value = true;
		const addConfig: ChannelConfig = {
			app_id: accountId,
			app_password: credential,
			dm_policy: dmPolicy.value,
			mention_mode: mentionMode.value,
			allowlist: allowlistItems.value,
		};
		if (webhookSecret.value.trim()) addConfig.webhook_secret = webhookSecret.value.trim();
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		addChannel(ChannelType.MsTeams, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: { message?: string; detail?: string } } | undefined;
			if (r?.ok) {
				showAddTeams.value = false;
				addModel.value = "";
				addAccount.value = "";
				dmPolicy.value = "allowlist";
				mentionMode.value = "mention";
				allowlistItems.value = [];
				accountDraft.value = "";
				passwordDraft.value = "";
				webhookSecret.value = "";
				baseUrlDraft.value = defaultTeamsBaseUrl();
				bootstrapEndpoint.value = "";
				advancedConfigPatch.value = "";
				loadChannels();
			} else {
				error.value = r?.error?.message || r?.error?.detail || t("common:errors.connectChannelFailed");
			}
		});
	}

	return (
		<ChannelDialog
			open={showAddTeams.value}
			onClose={() => {
				showAddTeams.value = false;
			}}
			title={t("channels:page.connectTeams")}
			submitLabel={saving.value ? t("common:status.connecting") : t("channels:page.connectTeams")}
			busy={saving.value}
			error={error.value}
			onSubmit={onSubmit}
		>
			{!tsLoading.value && (
				<PublicUrlNotice status={tsStatus.value} enabling={enablingFunnel.value} onEnableFunnel={onEnableFunnel} />
			)}
			<Notice tone="neutral" title={t("channels:teams.guideTitle")}>
				<div className="flex flex-col gap-2">
					<strong>{t("channels:teams.optionA")}</strong>
					<GuideSteps
						steps={[
							{ text: t("channels:teams.a1"), links: { link: "https://dev.teams.microsoft.com/bots" } },
							t("channels:teams.modalA2"),
							t("channels:teams.modalA3"),
						]}
					/>
					<strong>{t("channels:teams.optionB")}</strong>
					<GuideSteps
						steps={[
							{
								text: t("channels:teams.modalB1"),
								links: { link: "https://portal.azure.com/#create/Microsoft.AzureBot" },
							},
							t("channels:teams.modalB2"),
						]}
					/>
					<p>
						<GuideText text={t("channels:teams.thenGenerate")} />{" "}
						<ExternalLink href="https://antre-ai.github.io/docs/teams">{t("channels:teams.fullGuide")}</ExternalLink>
					</p>
				</div>
			</Notice>
			<ConnectionModeHint type={ChannelType.MsTeams} />
			<DraftField
				label={t("channels:teams.appId")}
				data-field="accountId"
				placeholder={t("channels:teams.appIdPlaceholder")}
				draft={accountDraft}
				onEdit={refreshBootstrapEndpoint}
			/>
			<SecretField
				label={t("channels:teams.appPassword")}
				data-field="credential"
				name="teams_app_password"
				placeholder={t("channels:teams.clientSecretPlaceholder")}
				draft={passwordDraft}
			/>
			<DraftField
				label={`${t("channels:teams.webhookSecret")} ${t("channels:teams.webhookSecretHint")}`}
				placeholder={t("channels:teams.autoGenerate")}
				draft={webhookSecret}
				onEdit={refreshBootstrapEndpoint}
			/>
			<DraftField
				label={`${t("channels:teams.publicBaseUrl")} ${t("channels:teams.publicBaseUrlHint")}`}
				hint={<GuideText text={t("channels:teams.httpsLocal")} links={TUNNEL_LINKS} />}
				placeholder="https://bot.example.com"
				draft={baseUrlDraft}
				onEdit={refreshBootstrapEndpoint}
			/>
			<Button className="self-start" onClick={onBootstrapTeams}>
				{t("channels:teams.bootstrap")}
			</Button>
			{bootstrapEndpoint.value && (
				<Field label={t("channels:teams.endpointLabel")} hint={t("channels:teams.endpointPaste")}>
					<CopyField label={t("channels:teams.endpointLabel")} value={bootstrapEndpoint.value} />
				</Field>
			)}
			<SharedChannelFields
				dmPolicy={dmPolicy}
				mentionMode={mentionMode}
				addModel={addModel}
				addAccount={addAccount}
				allowlistItems={allowlistItems}
			/>
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
