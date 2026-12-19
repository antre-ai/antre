// ── Add Slack modal ──────────────────────────────────────────

import { type Signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect } from "preact/hooks";

import {
	addChannel,
	buildSlackEndpoint,
	defaultTeamsBaseUrl,
	normalizeBaseUrlForWebhook,
	parseChannelConfigPatch,
	type SlackEndpoint,
} from "../../../channel-utils";
import { CopyField } from "../../../components/ui/CopyButton";
import { Field, Fieldset } from "../../../components/ui/Field";
import { TextField } from "../../../components/ui/Input";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType, type RpcError } from "../../../types";
import {
	type ChannelConfig,
	connectionModeHint,
	loadChannels,
	showAddSlack,
	slackInboundMode,
} from "../../ChannelsPage";
import { ChannelDialog, GuideSteps, GuideText } from "../ChannelDialog";
import {
	ADVANCED_FIELD,
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	ChoiceField,
	DraftField,
	PlacePolicyField,
	SecretField,
	SharedChannelFields,
} from "../ChannelFields";
import { failureReason, useFormErrors } from "../form-errors";
import { fetchTailscaleStatus, funnelAddress, TUNNEL_LINKS } from "../public-address";

/** Where Slack asks for each address, under the names of its own pages. */
const REQUEST_URLS: ReadonlyArray<{ label: string; endpoint: SlackEndpoint }> = [
	{ label: "Event Subscriptions", endpoint: "events" },
	{ label: "Interactivity", endpoint: "interactions" },
	{ label: "Slash Commands", endpoint: "commands" },
];

interface RequestUrlsProps {
	accountId: string;
	/** Where Slack can reach this server. Only these addresses use it: the server does not keep it. */
	publicAddress: Signal<string>;
}

/** The addresses to give to Slack, once the account has the name they contain. */
function RequestUrls({ accountId, publicAddress }: RequestUrlsProps): VNode {
	useEffect(() => {
		void fetchTailscaleStatus().then((status) => {
			const found = funnelAddress(status);
			if (found && publicAddress.value === defaultTeamsBaseUrl()) publicAddress.value = found;
		});
	}, []);
	const valid = normalizeBaseUrlForWebhook(publicAddress.value) !== "";
	return (
		<>
			<TextField
				label={t("channels:teams.publicBaseUrl")}
				hint={<GuideText text={t("channels:teams.httpsLocal")} links={TUNNEL_LINKS} />}
				error={valid ? undefined : t("channels:validation.publicUrl")}
				placeholder="https://bot.example.com"
				value={publicAddress.value}
				onInput={(address) => {
					publicAddress.value = address;
				}}
			/>
			<Fieldset
				legend={t("channels:slack.requestUrls")}
				hint={t(accountId ? "channels:slack.requestUrlsHint" : "channels:slack.requestUrlsWait")}
				data-testid="slack-request-urls"
			>
				{accountId && valid && (
					<div className="mt-1 flex flex-col gap-3">
						{REQUEST_URLS.map(({ label, endpoint }) => (
							<Field key={endpoint} label={label}>
								<CopyField label={label} value={buildSlackEndpoint(publicAddress.value, accountId, endpoint)} />
							</Field>
						))}
					</div>
				)}
			</Fieldset>
		</>
	);
}

export function AddSlackModal(): VNode {
	const errors = useFormErrors();
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const groupPolicy = useSignal("open");
	const mentionMode = useSignal("mention");
	const allowlistItems = useSignal<string[]>([]);
	const channelAllowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const botTokenDraft = useSignal("");
	const appTokenDraft = useSignal("");
	const apiBaseUrlDraft = useSignal("");
	const connectionMode = useSignal("socket_mode");
	const signingSecretDraft = useSignal("");
	const publicAddress = useSignal(defaultTeamsBaseUrl());
	const streamMode = useSignal("edit_in_place");
	const advancedConfigPatch = useSignal("");

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const botToken = botTokenDraft.value.trim();
		if (!accountId) {
			errors.blame("accountId", t("channels:validation.accountRequired"));
			return;
		}
		if (!botToken) {
			errors.blame("botToken", t("channels:validation.botTokenRequired"));
			return;
		}
		if (connectionMode.value === "socket_mode" && !appTokenDraft.value.trim()) {
			errors.blame("appToken", t("channels:validation.appTokenRequired"));
			return;
		}
		if (connectionMode.value === "events_api" && !signingSecretDraft.value.trim()) {
			errors.blame("signingSecret", t("channels:validation.signingRequired"));
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfigPatch.value);
		if (!advancedPatch.ok) {
			errors.blame(ADVANCED_FIELD, advancedPatch.error);
			return;
		}
		errors.clear();
		saving.value = true;
		const addConfig: ChannelConfig = {
			bot_token: botToken,
			app_token: appTokenDraft.value.trim(),
			connection_mode: connectionMode.value,
			dm_policy: dmPolicy.value,
			group_policy: groupPolicy.value,
			mention_mode: mentionMode.value,
			allowlist: allowlistItems.value,
			channel_allowlist: channelAllowlistItems.value,
			stream_mode: streamMode.value,
		};
		if (connectionMode.value === "events_api") {
			addConfig.signing_secret = signingSecretDraft.value.trim();
		}
		if (apiBaseUrlDraft.value.trim()) {
			addConfig.api_base_url = apiBaseUrlDraft.value.trim();
		}
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		if (addConfig.stream_mode === "native") {
			addConfig.thread_replies = true;
			addConfig.rich_blocks = false;
		}
		addChannel(ChannelType.Slack, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: RpcError } | undefined;
			if (r?.ok) {
				showAddSlack.value = false;
				addModel.value = "";
				addAccount.value = "";
				dmPolicy.value = "allowlist";
				groupPolicy.value = "open";
				mentionMode.value = "mention";
				allowlistItems.value = [];
				channelAllowlistItems.value = [];
				accountDraft.value = "";
				botTokenDraft.value = "";
				appTokenDraft.value = "";
				apiBaseUrlDraft.value = "";
				signingSecretDraft.value = "";
				publicAddress.value = defaultTeamsBaseUrl();
				connectionMode.value = "socket_mode";
				streamMode.value = "edit_in_place";
				advancedConfigPatch.value = "";
				loadChannels();
			} else {
				errors.refuse(failureReason(r?.error, t("common:errors.slackFailed")));
			}
		});
	}

	return (
		<ChannelDialog
			open={showAddSlack.value}
			onClose={() => {
				showAddSlack.value = false;
			}}
			title={t("channels:slack.connect")}
			submitLabel={saving.value ? t("common:status.connecting") : t("channels:slack.connect")}
			busy={saving.value}
			errors={errors}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:slack.guideTitle")} data-testid="slack-setup-guide">
				<GuideSteps
					steps={[
						{ text: t("channels:slack.guide1"), links: { link: "https://api.slack.com/apps" } },
						t("channels:slack.guide2"),
						t("channels:slack.guide3"),
						t("channels:slack.guide4"),
						t("channels:slack.guide5"),
						t("channels:slack.guide6"),
						t("channels:slack.guideEvents"),
					]}
				/>
			</Notice>
			<DraftField
				label={t("channels:form.accountId")}
				data-field="accountId"
				placeholder={t("channels:slack.accountIdPlaceholder")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:slack.botToken")}
				data-field="botToken"
				placeholder="xoxb-..."
				draft={botTokenDraft}
			/>
			<ChoiceField
				label={t("channels:slack.connectionMode")}
				hint={connectionModeHint(slackInboundMode(connectionMode.value))}
				data-field="connectionMode"
				choice={connectionMode}
				options={[
					{ value: "socket_mode", label: t("channels:slack.socketMode") },
					{ value: "events_api", label: t("channels:slack.eventsApi") },
				]}
			/>
			{connectionMode.value === "socket_mode" && (
				<SecretField
					label={t("channels:slack.appToken")}
					data-field="appToken"
					placeholder="xapp-..."
					draft={appTokenDraft}
				/>
			)}
			{connectionMode.value === "events_api" && (
				<>
					<SecretField
						label={t("channels:slack.signingSecret")}
						data-field="signingSecret"
						hint={t("channels:slack.signingSecretWhere")}
						draft={signingSecretDraft}
					/>
					<RequestUrls accountId={accountDraft.value.trim()} publicAddress={publicAddress} />
				</>
			)}
			<DraftField
				label={t("channels:slack.apiBaseUrl")}
				hint={t("channels:slack.apiBaseUrlHint")}
				data-field="apiBaseUrl"
				type="url"
				mono
				autoComplete="off"
				autoCapitalize="none"
				autoCorrect="off"
				spellcheck={false}
				placeholder="https://slack.com/api"
				draft={apiBaseUrlDraft}
			/>
			<ChoiceField
				id="slack-stream-mode"
				label={t("channels:slack.streaming")}
				hint={t("channels:slack.nativeStreamingHint")}
				choice={streamMode}
				options={[
					{ value: "edit_in_place", label: t("channels:slack.streamEdit") },
					{ value: "native", label: t("channels:slack.streamNative") },
					{ value: "off", label: t("channels:slack.streamOff") },
				]}
			/>
			<PlacePolicyField type={ChannelType.Slack} policy={groupPolicy} />
			<SharedChannelFields
				type={ChannelType.Slack}
				dmPolicy={dmPolicy}
				mentionMode={mentionMode}
				addModel={addModel}
				addAccount={addAccount}
				allowlistItems={allowlistItems}
			/>
			<AllowlistField
				label={t("channels:slack.channelAllowlist")}
				items={channelAllowlistItems}
				example="C0123456789"
			/>
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
