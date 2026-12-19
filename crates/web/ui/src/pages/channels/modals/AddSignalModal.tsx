// ── Add Signal modal ─────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, deriveSignalAccountId, parseChannelConfigPatch } from "../../../channel-utils";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType, type RpcError } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddSignal } from "../../ChannelsPage";
import { ChannelDialog, GuideText } from "../ChannelDialog";
import {
	ADVANCED_FIELD,
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	ChannelModelField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	PlacePolicyField,
	SenderAllowlistField,
} from "../ChannelFields";
import { failureReason, useFormErrors } from "../form-errors";

export function AddSignalModal(): VNode {
	const errors = useFormErrors();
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
		errors.clear();
	}

	function onSubmit(): void {
		const account = accountDraft.value.trim();
		const httpUrl = httpUrlDraft.value.trim();
		if (!account) {
			errors.blame("account", t("channels:validation.signalRequired"));
			return;
		}
		if (!httpUrl) {
			errors.blame("httpUrl", t("channels:signal.daemonRequired"));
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
			const r = res as { ok?: boolean; error?: RpcError } | undefined;
			if (r?.ok) {
				showAddSignal.value = false;
				reset();
				loadChannels();
			} else {
				errors.refuse(failureReason(r?.error, t("common:errors.connectChannelFailed")));
			}
		});
	}

	return (
		<ChannelDialog
			open={showAddSignal.value}
			onClose={() => {
				showAddSignal.value = false;
			}}
			title={t("channels:signal.connect")}
			submitLabel={saving.value ? t("common:status.connecting") : t("channels:signal.connect")}
			busy={saving.value}
			errors={errors}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:signal.requires")}>
				<p className="text-small">
					<GuideText text={t("channels:signal.intro")} links={{ link: "https://github.com/AsamK/signal-cli" }} />
				</p>
				<CodeBlock
					className="mt-2"
					label={t("channels:signal.daemonCommand")}
					text="signal-cli daemon --http localhost:8080"
					wrap
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.Signal} />
			<DraftField
				label={t("channels:signal.account")}
				data-field="account"
				autoComplete="off"
				placeholder={t("channels:signal.accountPlaceholder")}
				draft={accountDraft}
			/>
			<DraftField
				label={t("channels:signal.daemonUrl")}
				data-field="httpUrl"
				type="url"
				mono
				placeholder="http://127.0.0.1:8080"
				draft={httpUrlDraft}
			/>
			<DmPolicyField policy={dmPolicy} />
			<PlacePolicyField type={ChannelType.Signal} policy={groupPolicy} />
			<MentionModeField type={ChannelType.Signal} policy={mentionMode} />
			<ChannelModelField model={addModel} account={addAccount} />
			<SenderAllowlistField type={ChannelType.Signal} items={allowlistItems} />
			<AllowlistField
				label={t("channels:signal.groupAllowlist")}
				items={groupAllowlistItems}
				placeholder={t("channels:signal.groupIdPlaceholder")}
			/>
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
