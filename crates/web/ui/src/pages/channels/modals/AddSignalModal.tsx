// ── Add Signal modal ─────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { addChannel, deriveSignalAccountId, parseChannelConfigPatch } from "../../../channel-utils";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { type ChannelConfig, ConnectionModeHint, loadChannels, showAddSignal } from "../../ChannelsPage";
import { ChannelDialog, GuideText } from "../ChannelDialog";
import {
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	ChannelModelField,
	DmPolicyField,
	DraftField,
	MentionModeField,
} from "../ChannelFields";
import { SignalGroupPolicyField } from "../SignalFields";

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

	function onSubmit(): void {
		const account = accountDraft.value.trim();
		const httpUrl = httpUrlDraft.value.trim();
		if (!account) {
			error.value = t("channels:validation.signalRequired");
			return;
		}
		if (!httpUrl) {
			error.value = t("channels:signal.daemonRequired");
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
		<ChannelDialog
			open={showAddSignal.value}
			onClose={() => {
				showAddSignal.value = false;
			}}
			title={t("channels:signal.connect")}
			submitLabel={saving.value ? t("common:status.connecting") : t("channels:signal.connect")}
			busy={saving.value}
			error={error.value}
			onSubmit={onSubmit}
		>
			<Notice tone="neutral" title={t("channels:signal.requires")}>
				<GuideText text={t("channels:signal.intro")} links={{ link: "https://github.com/AsamK/signal-cli" }} />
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
			<SignalGroupPolicyField policy={groupPolicy} />
			<MentionModeField
				policy={mentionMode}
				mention={t("channels:matrix.mustMention")}
				none={t("channels:signal.noGroups")}
			/>
			<ChannelModelField model={addModel} account={addAccount} />
			<AllowlistField label={t("channels:form.dmAllowlistLabel")} items={allowlistItems} />
			<AllowlistField label={t("channels:signal.groupAllowlist")} items={groupAllowlistItems} />
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
