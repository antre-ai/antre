// ── Add Signal modal ─────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, deriveSignalAccountId, parseChannelConfigPatch } from "../../../channel-utils";
import { ModelAccountSelect } from "../../../components/AccountSelect";
import { RichText } from "../../../components/RichText";
import { t } from "../../../i18n";
import { models as modelsSig } from "../../../stores/model-store";
import { targetValue } from "../../../typed-events";
import { ChannelType } from "../../../types";
import { Modal } from "../../../ui";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddSignal } from "../../ChannelsPage";
import { AdvancedConfigPatchField, AllowlistInput, applyModelToConfig } from "../ChannelFields";

export function AddSignalModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const allowlistItems = useSignal<string[]>([]);
	const groupAllowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const httpUrlDraft = useSignal("http://127.0.0.1:8080");
	const dmPolicy = useSignal("allowlist");
	const groupPolicy = useSignal("disabled");
	const mentionMode = useSignal("mention");
	const advancedConfigPatch = useSignal("");

	function reset(): void {
		addModel.value = "";
		addAccount.value = "";
		allowlistItems.value = [];
		groupAllowlistItems.value = [];
		accountDraft.value = "";
		httpUrlDraft.value = "http://127.0.0.1:8080";
		dmPolicy.value = "allowlist";
		groupPolicy.value = "disabled";
		mentionMode.value = "mention";
		advancedConfigPatch.value = "";
		error.value = "";
	}

	function onSubmit(e: Event): void {
		e.preventDefault();
		const account = accountDraft.value.trim();
		const httpUrl = httpUrlDraft.value.trim();
		if (!account) {
			error.value = t("channels:validation.signalRequired");
			return;
		}
		if (!httpUrl) {
			error.value = "signal-cli daemon URL is required.";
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
			http_url: httpUrl,
			dm_policy: dmPolicy.value,
			allowlist: allowlistItems.value,
			group_policy: groupPolicy.value,
			group_allowlist: groupAllowlistItems.value,
			mention_mode: mentionMode.value,
		};
		addConfig.account = account;
		const accountId = deriveSignalAccountId(account);
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		addChannel(ChannelType.Signal, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: { message?: string; detail?: string } } | undefined;
			if (r?.ok) {
				showAddSignal.value = false;
				reset();
				loadChannels();
			} else {
				error.value = r?.error?.message || r?.error?.detail || t("common:errors.connectChannelFailed");
			}
		});
	}

	return (
		<Modal
			show={showAddSignal.value}
			onClose={() => {
				showAddSignal.value = false;
			}}
			title={t("channels:signal.connect")}
		>
			<div className="channel-form">
				<div className="channel-card">
					<div>
						<span className="text-xs font-medium text-[var(--text-strong)]">{t("channels:signal.requires")}</span>
						{/* biome-ignore lint: single-line keeps whitespace intact */}
						<div className="text-xs text-[var(--muted)] channel-help">
							<RichText
								text={t("channels:signal.intro")}
								tags={{
									link: (children, key) => (
										<a
											key={key}
											href="https://github.com/AsamK/signal-cli"
											target="_blank"
											rel="noopener noreferrer"
											className="underline text-[var(--text-strong)]"
										>
											{children}
										</a>
									),
								}}
							/>
						</div>
						<code className="text-[10px] bg-[var(--surface1)] px-1.5 py-0.5 rounded mt-1 block">
							signal-cli daemon --http localhost:8080
						</code>
					</div>
				</div>
				<ConnectionModeHint type={ChannelType.Signal} />
				<label className="text-xs text-[var(--muted)]">{t("channels:signal.account")}</label>
				<input
					data-field="account"
					type="text"
					placeholder="e.g. +15551234567"
					value={accountDraft.value}
					onInput={(e) => {
						accountDraft.value = targetValue(e);
					}}
					className="channel-input"
					autoComplete="off"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:signal.daemonUrl")}</label>
				<input
					data-field="httpUrl"
					type="url"
					placeholder="http://127.0.0.1:8080"
					value={httpUrlDraft.value}
					onInput={(e) => {
						httpUrlDraft.value = targetValue(e);
					}}
					className="channel-input"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:form.dmPolicyLabel")}</label>
				<select
					data-field="dmPolicy"
					className="channel-select"
					value={dmPolicy.value}
					onChange={(e) => {
						dmPolicy.value = targetValue(e);
					}}
				>
					<option value="allowlist">{t("channels:form.dmPolicyAllowlist")}</option>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
				<label className="text-xs text-[var(--muted)]">{t("channels:signal.groupPolicy")}</label>
				<select
					data-field="groupPolicy"
					className="channel-select"
					value={groupPolicy.value}
					onChange={(e) => {
						groupPolicy.value = targetValue(e);
					}}
				>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
					<option value="allowlist">{t("channels:form.dmPolicyAllowlist")}</option>
					<option value="open">{t("channels:signal.groupOpen")}</option>
				</select>
				<label className="text-xs text-[var(--muted)]">{t("channels:form.mentionModeLabel")}</label>
				<select
					data-field="mentionMode"
					className="channel-select"
					value={mentionMode.value}
					onChange={(e) => {
						mentionMode.value = targetValue(e);
					}}
				>
					<option value="mention">{t("channels:matrix.mustMention")}</option>
					<option value="always">{t("channels:form.mentionModeAlways")}</option>
					<option value="none">{t("channels:signal.noGroups")}</option>
				</select>
				<label className="text-xs text-[var(--muted)]">{t("channels:form.defaultModelLabel")}</label>
				<ModelAccountSelect
					models={modelsSig.value}
					model={addModel.value}
					account={addAccount.value}
					onChange={(model, account) => {
						addModel.value = model;
						addAccount.value = account;
					}}
					accountFieldId="channelAccount"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:form.dmAllowlistLabel")}</label>
				<AllowlistInput
					value={allowlistItems.value}
					onChange={(v) => {
						allowlistItems.value = v;
					}}
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:signal.groupAllowlist")}</label>
				<AllowlistInput
					value={groupAllowlistItems.value}
					onChange={(v) => {
						groupAllowlistItems.value = v;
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
					{saving.value ? t("common:status.connecting") : t("channels:signal.connect")}
				</button>
			</div>
		</Modal>
	);
}
