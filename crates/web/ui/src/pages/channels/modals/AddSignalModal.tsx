// ── Add Signal modal ─────────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";

import { deriveSignalAccountId } from "../../../channel-utils";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { ConnectionModeHint, finishDialog } from "../../ChannelsPage";
import { GuideText } from "../ChannelDialog";
import {
	AllowlistField,
	ChannelModelField,
	DmPolicyField,
	DraftField,
	MentionModeField,
	PlacePolicyField,
	SenderAllowlistField,
} from "../ChannelFields";
import { ConnectDialog } from "../ConnectDialog";
import { required, useChannelForm } from "../channel-form";

export function AddSignalModal(): VNode {
	const form = useChannelForm(ChannelType.Signal);
	const allowlistItems = useSignal<string[]>([]);
	const groupAllowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const httpUrlDraft = useSignal("http://127.0.0.1:8080");
	const dmPolicy = useSignal("allowlist");
	const groupPolicy = useSignal("disabled");
	const mentionMode = useSignal("mention");

	function onSubmit(): void {
		const account = accountDraft.value.trim();
		const wrong = {
			account: required(account, t("channels:signal.accountRequired")),
			httpUrl: required(httpUrlDraft.value, t("channels:signal.daemonRequired")),
		};
		if (!form.check(wrong)) return;
		void form
			.connect(deriveSignalAccountId(account), {
				http_url: httpUrlDraft.value.trim(),
				dm_policy: dmPolicy.value,
				allowlist: allowlistItems.value,
				group_policy: groupPolicy.value,
				group_allowlist: groupAllowlistItems.value,
				mention_mode: mentionMode.value,
				account,
			})
			.then((connected) => {
				if (connected) finishDialog(ChannelType.Signal);
			});
	}

	return (
		<ConnectDialog type={ChannelType.Signal} title={t("channels:signal.connect")} form={form} onSubmit={onSubmit}>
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
				required
				autoComplete="off"
				placeholder={t("channels:signal.accountPlaceholder")}
				draft={accountDraft}
			/>
			<DraftField
				label={t("channels:signal.daemonUrl")}
				data-field="httpUrl"
				required
				type="url"
				mono
				placeholder="http://127.0.0.1:8080"
				draft={httpUrlDraft}
			/>
			<DmPolicyField policy={dmPolicy} />
			<PlacePolicyField type={ChannelType.Signal} policy={groupPolicy} />
			<MentionModeField type={ChannelType.Signal} policy={mentionMode} />
			<ChannelModelField model={form.model} account={form.account} />
			<SenderAllowlistField type={ChannelType.Signal} items={allowlistItems} />
			<AllowlistField
				label={t("channels:signal.groupAllowlist")}
				items={groupAllowlistItems}
				placeholder={t("channels:signal.groupIdPlaceholder")}
			/>
		</ConnectDialog>
	);
}
