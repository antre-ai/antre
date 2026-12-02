// ── Add Slack modal ──────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, parseChannelConfigPatch } from "../../../channel-utils";
import { RichText } from "../../../components/RichText";
import { t } from "../../../i18n";
import { models as modelsSig } from "../../../stores/model-store";
import { targetValue } from "../../../typed-events";
import { ChannelType } from "../../../types";
import { Modal } from "../../../ui";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddSlack } from "../../ChannelsPage";
import { AdvancedConfigPatchField, AllowlistInput, SharedChannelFields } from "../ChannelFields";

export function AddSlackModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const allowlistItems = useSignal<string[]>([]);
	const channelAllowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const botTokenDraft = useSignal("");
	const appTokenDraft = useSignal("");
	const apiBaseUrlDraft = useSignal("");
	const connectionMode = useSignal("socket_mode");
	const signingSecretDraft = useSignal("");
	const streamMode = useSignal("edit_in_place");
	const advancedConfigPatch = useSignal("");

	function onSubmit(e: Event): void {
		e.preventDefault();
		const form = (e.target as HTMLElement).closest(".channel-form") as HTMLElement;
		const accountId = accountDraft.value.trim();
		const botToken = botTokenDraft.value.trim();
		if (!accountId) {
			error.value = t("channels:validation.accountRequired");
			return;
		}
		if (!botToken) {
			error.value = t("channels:validation.botTokenRequired");
			return;
		}
		if (connectionMode.value === "socket_mode" && !appTokenDraft.value.trim()) {
			error.value = t("channels:validation.appTokenRequired");
			return;
		}
		if (connectionMode.value === "events_api" && !signingSecretDraft.value.trim()) {
			error.value = t("channels:validation.signingRequired");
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
			bot_token: botToken,
			app_token: appTokenDraft.value.trim(),
			connection_mode: connectionMode.value,
			dm_policy: (form.querySelector("[data-field=dmPolicy]") as HTMLSelectElement).value,
			group_policy: (form.querySelector("[data-field=groupPolicy]") as HTMLSelectElement)?.value || "open",
			mention_mode: (form.querySelector("[data-field=mentionMode]") as HTMLSelectElement).value,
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
		if (addModel.value) {
			addConfig.model = addModel.value;
			const found = modelsSig.value.find((x) => x.id === addModel.value);
			if (found?.provider) addConfig.model_provider = found.provider;
		}
		Object.assign(addConfig, advancedPatch.value);
		if (addConfig.stream_mode === "native") {
			addConfig.thread_replies = true;
			addConfig.rich_blocks = false;
		}
		addChannel(ChannelType.Slack, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: { message?: string; detail?: string } } | undefined;
			if (r?.ok) {
				showAddSlack.value = false;
				addModel.value = "";
				allowlistItems.value = [];
				channelAllowlistItems.value = [];
				accountDraft.value = "";
				botTokenDraft.value = "";
				appTokenDraft.value = "";
				apiBaseUrlDraft.value = "";
				signingSecretDraft.value = "";
				connectionMode.value = "socket_mode";
				streamMode.value = "edit_in_place";
				advancedConfigPatch.value = "";
				loadChannels();
			} else {
				error.value = r?.error?.message || r?.error?.detail || t("common:errors.slackFailed");
			}
		});
	}

	return (
		<Modal
			show={showAddSlack.value}
			onClose={() => {
				showAddSlack.value = false;
			}}
			title={t("channels:slack.connect")}
		>
			<div className="channel-form">
				<div className="channel-card" data-testid="slack-setup-guide">
					<div>
						<span className="text-xs font-medium text-[var(--text-strong)]">{t("channels:slack.guideTitle")}</span>
						<div className="text-xs text-[var(--muted)] channel-help">
							<RichText
								text={t("channels:slack.guide1")}
								tags={{
									link: (children, key) => (
										<a
											key={key}
											href="https://api.slack.com/apps"
											target="_blank"
											className="text-[var(--accent)] underline"
											rel="noopener"
										>
											{children}
										</a>
									),
								}}
							/>
						</div>
						<div className="text-xs text-[var(--muted)]">
							<RichText
								text={t("channels:slack.guide2")}
								tags={{
									code: (children, key) => (
										<code key={key} className="text-[var(--accent)]">
											{children}
										</code>
									),
								}}
							/>
						</div>
						<div className="text-xs text-[var(--muted)]">
							<RichText
								text={t("channels:slack.guide3")}
								tags={{
									code: (children, key) => (
										<code key={key} className="text-[var(--accent)]">
											{children}
										</code>
									),
								}}
							/>
						</div>
						<div className="text-xs text-[var(--muted)]">
							<RichText
								text={t("channels:slack.guide4")}
								tags={{
									code: (children, key) => (
										<code key={key} className="text-[var(--accent)]">
											{children}
										</code>
									),
								}}
							/>
						</div>
						<div className="text-xs text-[var(--muted)]">{t("channels:slack.guide5")}</div>
						<div className="text-xs text-[var(--muted)]">
							<RichText
								text={t("channels:slack.guide6")}
								tags={{
									code: (children, key) => (
										<code key={key} className="text-[var(--accent)]">
											{children}
										</code>
									),
								}}
							/>
						</div>
						<div className="text-xs text-[var(--muted)]">
							<RichText
								text={t("channels:slack.guide7")}
								tags={{
									code: (children, key) => (
										<code key={key} className="text-[var(--accent)]">
											{children}
										</code>
									),
								}}
							/>
						</div>
					</div>
				</div>
				<ConnectionModeHint type={ChannelType.Slack} />
				<label className="text-xs text-[var(--muted)]">{t("channels:form.accountId")}</label>
				<input
					data-field="accountId"
					type="text"
					placeholder={t("channels:slack.accountIdPlaceholder")}
					value={accountDraft.value}
					onInput={(e) => {
						accountDraft.value = targetValue(e);
					}}
					className="channel-input"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:slack.botToken")}</label>
				<input
					data-field="botToken"
					type="password"
					placeholder="xoxb-..."
					className="channel-input"
					value={botTokenDraft.value}
					onInput={(e) => {
						botTokenDraft.value = targetValue(e);
					}}
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:slack.connectionMode")}</label>
				<select
					data-field="connectionMode"
					className="channel-select"
					value={connectionMode.value}
					onChange={(e) => {
						connectionMode.value = targetValue(e);
					}}
				>
					<option value="socket_mode">{t("channels:slack.socketMode")}</option>
					<option value="events_api">{t("channels:slack.eventsApi")}</option>
				</select>
				{connectionMode.value === "socket_mode" && (
					<>
						<label className="text-xs text-[var(--muted)]">{t("channels:slack.appToken")}</label>
						<input
							data-field="appToken"
							type="password"
							placeholder="xapp-..."
							className="channel-input"
							value={appTokenDraft.value}
							onInput={(e) => {
								appTokenDraft.value = targetValue(e);
							}}
							autoComplete="new-password"
							autoCapitalize="none"
							autoCorrect="off"
							spellcheck={false}
						/>
					</>
				)}
				{connectionMode.value === "events_api" && (
					<>
						<label className="text-xs text-[var(--muted)]">{t("channels:slack.signingSecret")}</label>
						<input
							data-field="signingSecret"
							type="password"
							placeholder={t("channels:slack.signingSecretPlaceholder")}
							className="channel-input"
							value={signingSecretDraft.value}
							onInput={(e) => {
								signingSecretDraft.value = targetValue(e);
							}}
							autoComplete="new-password"
							autoCapitalize="none"
							autoCorrect="off"
							spellcheck={false}
						/>
					</>
				)}
				<label className="text-xs text-[var(--muted)]">{t("channels:slack.apiBaseUrl")}</label>
				<input
					data-field="apiBaseUrl"
					type="url"
					placeholder="https://slack.com/api"
					className="channel-input"
					value={apiBaseUrlDraft.value}
					onInput={(e) => {
						apiBaseUrlDraft.value = targetValue(e);
					}}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
				/>
				<div className="text-xs text-[var(--muted)] -mt-2">{t("channels:slack.apiBaseUrlHint")}</div>
				<label className="text-xs text-[var(--muted)]" htmlFor="slack-stream-mode">
					{t("channels:slack.streaming")}
				</label>
				<select
					id="slack-stream-mode"
					className="channel-select"
					value={streamMode.value}
					onChange={(e) => {
						streamMode.value = targetValue(e);
					}}
					aria-label={t("channels:slack.streaming")}
				>
					<option value="edit_in_place">{t("channels:slack.streamEdit")}</option>
					<option value="native">{t("channels:slack.streamNative")}</option>
					<option value="off">{t("channels:slack.streamOff")}</option>
				</select>
				<div className="text-xs text-[var(--muted)] -mt-2">{t("channels:slack.nativeStreamingHint")}</div>
				<label className="text-xs text-[var(--muted)]">{t("channels:slack.groupPolicy")}</label>
				<select data-field="groupPolicy" className="channel-select">
					<option value="open">{t("channels:slack.groupOpen")}</option>
					<option value="allowlist">{t("channels:slack.groupAllowlist")}</option>
					<option value="disabled">{t("channels:slack.groupDisabled")}</option>
				</select>
				<SharedChannelFields addModel={addModel} allowlistItems={allowlistItems} />
				<label className="text-xs text-[var(--muted)]">{t("channels:slack.channelAllowlist")}</label>
				<AllowlistInput
					value={channelAllowlistItems.value}
					onChange={(items) => {
						channelAllowlistItems.value = items;
					}}
				/>
				<AdvancedConfigPatchField
					value={advancedConfigPatch.value}
					onInput={(value) => {
						advancedConfigPatch.value = value;
					}}
				/>
				{error.value && <div className="text-xs text-[var(--error)] py-1">{error.value}</div>}
				<button className="provider-btn" onClick={onSubmit} disabled={saving.value}>
					{saving.value ? t("common:status.connecting") : t("channels:slack.connect")}
				</button>
			</div>
		</Modal>
	);
}
