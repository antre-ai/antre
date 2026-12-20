// ── Add Microsoft Teams modal ────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect } from "preact/hooks";

import { buildTeamsEndpoint, defaultTeamsBaseUrl, generateWebhookSecretHex } from "../../../channel-utils";
import { Button } from "../../../components/ui/Button";
import { CopyField } from "../../../components/ui/CopyButton";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Field } from "../../../components/ui/Field";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { answerReason, fetchAnswer, reasonOf } from "../../../refusal";
import { ChannelType } from "../../../types";
import { type ChannelConfig, finishDialog, type TailscaleStatus } from "../../ChannelsPage";
import { GuideSteps, GuideText } from "../ChannelDialog";
import { DraftField, SecretField, SharedChannelFields } from "../ChannelFields";
import { ConnectDialog } from "../ConnectDialog";
import { required, useChannelForm } from "../channel-form";
import { fetchTailscaleStatus, funnelAddress, TUNNEL_LINKS } from "../public-address";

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
	const form = useChannelForm(ChannelType.MsTeams);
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

	useEffect(() => {
		void fetchTailscaleStatus().then((status) => {
			tsStatus.value = status;
			tsLoading.value = false;
			const found = funnelAddress(status);
			if (found && baseUrlDraft.value === defaultTeamsBaseUrl()) baseUrlDraft.value = found;
		});
	}, []);

	function onEnableFunnel(): void {
		enablingFunnel.value = true;
		form.errors.clear();
		fetchAnswer("/api/tailscale/configure", {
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
					form.errors.refuse(answerReason(data, t("common:errors.funnelFailed")));
				}
			})
			.catch((e: unknown) => {
				enablingFunnel.value = false;
				form.errors.refuse(reasonOf(e));
			});
	}

	function refreshBootstrapEndpoint(): void {
		if (!bootstrapEndpoint.value) return;
		bootstrapEndpoint.value = buildTeamsEndpoint(baseUrlDraft.value, accountDraft.value, webhookSecret.value);
	}

	function onBootstrapTeams(): void {
		const accountId = accountDraft.value.trim();
		if (!form.errors.accept({ accountId: required(accountId, t("channels:validation.appIdFirst")) })) return;
		if (!webhookSecret.value.trim()) webhookSecret.value = generateWebhookSecretHex();
		const endpoint = buildTeamsEndpoint(baseUrlDraft.value, accountId, webhookSecret.value.trim());
		if (form.errors.accept({ publicBaseUrl: endpoint ? null : t("channels:teams.invalidBaseUrl") })) {
			bootstrapEndpoint.value = endpoint;
		}
	}

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const wrong = {
			accountId: required(accountId, t("channels:validation.appIdRequired")),
			credential: required(passwordDraft.value, t("channels:teams.appPasswordRequired")),
		};
		if (!form.check(wrong)) return;
		const config: ChannelConfig = {
			app_id: accountId,
			app_password: passwordDraft.value.trim(),
			dm_policy: dmPolicy.value,
			mention_mode: mentionMode.value,
			allowlist: allowlistItems.value,
		};
		if (webhookSecret.value.trim()) config.webhook_secret = webhookSecret.value.trim();
		void form.connect(accountId, config).then((connected) => {
			if (connected) finishDialog(ChannelType.MsTeams);
		});
	}

	return (
		<ConnectDialog type={ChannelType.MsTeams} title={t("channels:page.connectTeams")} form={form} onSubmit={onSubmit}>
			{!tsLoading.value && (
				<PublicUrlNotice status={tsStatus.value} enabling={enablingFunnel.value} onEnableFunnel={onEnableFunnel} />
			)}
			<Notice tone="neutral" title={t("channels:teams.guideTitle")}>
				<div className="flex flex-col gap-2 text-small">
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
							t("channels:teams.b3"),
						]}
					/>
					<p>
						<GuideText text={t("channels:teams.thenGenerate")} />{" "}
						<ExternalLink href="https://antre-ai.github.io/docs/teams">{t("channels:teams.fullGuide")}</ExternalLink>
					</p>
				</div>
			</Notice>
			<DraftField
				label={t("channels:teams.appId")}
				data-field="accountId"
				required
				placeholder={t("channels:teams.appIdPlaceholder")}
				draft={accountDraft}
				onEdit={refreshBootstrapEndpoint}
			/>
			<SecretField
				label={t("channels:teams.appPassword")}
				data-field="credential"
				required
				name="teams_app_password"
				placeholder={t("channels:teams.clientSecretPlaceholder")}
				draft={passwordDraft}
			/>
			<DraftField
				label={t("channels:teams.webhookSecret")}
				hint={t("channels:teams.autoGenerate")}
				data-field="webhookSecret"
				draft={webhookSecret}
				onEdit={refreshBootstrapEndpoint}
			/>
			<DraftField
				label={t("channels:teams.publicBaseUrl")}
				data-field="publicBaseUrl"
				hint={<GuideText text={t("channels:teams.httpsLocal")} links={TUNNEL_LINKS} />}
				placeholder="https://bot.example.com"
				draft={baseUrlDraft}
				onEdit={refreshBootstrapEndpoint}
			/>
			<div className="flex flex-col gap-4" aria-live="polite">
				<Button className="self-start" onClick={onBootstrapTeams}>
					{t("channels:teams.generateEndpoint")}
				</Button>
				{bootstrapEndpoint.value && (
					<Field label={t("channels:teams.endpointLabel")} hint={t("channels:teams.endpointPaste")}>
						<CopyField label={t("channels:teams.endpointLabel")} value={bootstrapEndpoint.value} />
					</Field>
				)}
			</div>
			<SharedChannelFields
				type={ChannelType.MsTeams}
				dmPolicy={dmPolicy}
				mentionMode={mentionMode}
				form={form}
				allowlistItems={allowlistItems}
			/>
		</ConnectDialog>
	);
}
