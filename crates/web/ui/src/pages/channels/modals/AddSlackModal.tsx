// ── Add Slack modal ──────────────────────────────────────────

import { type Signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect } from "preact/hooks";

import {
	buildSlackEndpoint,
	defaultTeamsBaseUrl,
	normalizeBaseUrlForWebhook,
	type SlackEndpoint,
} from "../../../channel-utils";
import { CopyField } from "../../../components/ui/CopyButton";
import { Field, Fieldset } from "../../../components/ui/Field";
import { TextField } from "../../../components/ui/Input";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { type ChannelConfig, connectionModeHint, finishDialog, slackInboundMode } from "../../ChannelsPage";
import { GuideSteps, GuideText } from "../ChannelDialog";
import {
	AllowlistField,
	ChoiceField,
	DraftField,
	PlacePolicyField,
	SecretField,
	SharedChannelFields,
} from "../ChannelFields";
import { ConnectDialog } from "../ConnectDialog";
import { required, useChannelForm } from "../channel-form";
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
				error={valid ? undefined : t("channels:teams.invalidBaseUrl")}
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
				{accountId && valid
					? REQUEST_URLS.map(({ label, endpoint }) => (
							<Field key={endpoint} label={label}>
								<CopyField label={label} value={buildSlackEndpoint(publicAddress.value, accountId, endpoint)} />
							</Field>
						))
					: null}
			</Fieldset>
		</>
	);
}

export function AddSlackModal(): VNode {
	const form = useChannelForm(ChannelType.Slack);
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

	function onSubmit(): void {
		const accountId = accountDraft.value.trim();
		const bySocket = connectionMode.value === "socket_mode";
		const wrong = {
			accountId: required(accountId, t("channels:form.accountIdRequired")),
			botToken: required(botTokenDraft.value, t("channels:slack.botTokenRequired")),
			appToken: bySocket ? required(appTokenDraft.value, t("channels:slack.appTokenRequired")) : null,
			signingSecret: bySocket ? null : required(signingSecretDraft.value, t("channels:slack.signingSecretRequired")),
		};
		if (!form.check(wrong)) return;
		const config: ChannelConfig = {
			bot_token: botTokenDraft.value.trim(),
			app_token: appTokenDraft.value.trim(),
			connection_mode: connectionMode.value,
			dm_policy: dmPolicy.value,
			group_policy: groupPolicy.value,
			mention_mode: mentionMode.value,
			allowlist: allowlistItems.value,
			channel_allowlist: channelAllowlistItems.value,
			stream_mode: streamMode.value,
		};
		if (!bySocket) config.signing_secret = signingSecretDraft.value.trim();
		if (apiBaseUrlDraft.value.trim()) config.api_base_url = apiBaseUrlDraft.value.trim();
		void form.connect(accountId, config).then((connected) => {
			if (connected) finishDialog(ChannelType.Slack);
		});
	}

	return (
		<ConnectDialog type={ChannelType.Slack} title={t("channels:slack.connect")} form={form} onSubmit={onSubmit}>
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
				required
				placeholder={t("channels:slack.accountIdPlaceholder")}
				draft={accountDraft}
			/>
			<SecretField
				label={t("channels:slack.botToken")}
				data-field="botToken"
				required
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
					required
					placeholder="xapp-..."
					draft={appTokenDraft}
				/>
			)}
			{connectionMode.value === "events_api" && (
				<>
					<SecretField
						label={t("channels:slack.signingSecret")}
						data-field="signingSecret"
						required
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
				form={form}
				allowlistItems={allowlistItems}
			/>
			<AllowlistField
				label={t("channels:slack.channelAllowlist")}
				items={channelAllowlistItems}
				example="C0123456789"
			/>
		</ConnectDialog>
	);
}
