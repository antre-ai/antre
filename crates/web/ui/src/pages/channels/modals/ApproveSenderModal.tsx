// ── Approve sender modal ─────────────────────────────────────
//
// Approving a sender for access and granting them host privilege are separate
// decisions, so the role is always an explicit choice here rather than a side
// effect of "Approve". Operator is pre-selected only while the account has no
// operators at all — on a fresh install the person holding the OTP code read it
// off this very UI, so they are almost certainly the owner, and making them
// hunt for their own platform ID in another settings page is pure friction.
// Once one operator exists, the next sender is a guest by default.

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { RichText } from "../../../components/RichText";
import { ChoiceCards } from "../../../components/ui/ChoiceCards";
import { useFormErrors } from "../../../components/ui/form-errors";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { reasonOf } from "../../../refusal";
import type { RpcError } from "../../../types";
import { showToast } from "../../../ui";
import {
	type Channel,
	loadChannels,
	loadSenders,
	pendingApproval,
	type SenderEntry,
	selectedSenderChannel,
} from "../../ChannelsPage";
import { ChannelDialog } from "../ChannelDialog";

type ApprovalRole = "guest" | "operator";

export function ApproveSenderModal(): VNode | null {
	const sender = pendingApproval.value;
	const channel = selectedSenderChannel();
	return sender && channel && <ApproveSenderForm sender={sender} channel={channel} />;
}

interface ApproveSenderFormProps {
	sender: SenderEntry;
	channel: Channel;
}

/** Mounted anew for each sender: the dialog puts the focus on the role that is chosen when it is first drawn. */
function ApproveSenderForm({ sender, channel }: ApproveSenderFormProps): VNode {
	const hasOperators = (channel.config?.operators?.length ?? 0) > 0;
	const role = useSignal<ApprovalRole>(hasOperators ? "guest" : "operator");
	const errors = useFormErrors();
	const saving = useSignal(false);
	const open = useRef(true);
	useEffect(
		() => () => {
			open.current = false;
		},
		[],
	);

	// Operators are matched as exact platform IDs, so the operator grant needs
	// peer_id even when the allowlist entry is a username.
	const identifier = sender.username || sender.peer_id;

	function close(): void {
		pendingApproval.value = null;
	}

	function approve(): void {
		saving.value = true;
		errors.clear();
		sendRpc("channels.senders.approve", {
			type: channel.type,
			account_id: channel.account_id,
			identifier,
			peer_id: sender.peer_id,
			role: role.value,
		})
			.then((res) => {
				const r = res as { ok?: boolean; error?: RpcError } | undefined;
				if (!r?.ok) {
					const reason = reasonOf(r?.error, t("common:errors.approvalFailed"));
					if (open.current) errors.refuse(reason);
					else showToast(reason, "error");
					saving.value = false;
					return;
				}
				// Another sender may be on screen by now.
				if (open.current) close();
				loadSenders();
				loadChannels();
			})
			.catch((e: unknown) => {
				errors.refuse(reasonOf(e));
				saving.value = false;
			});
	}

	return (
		<ChannelDialog
			open
			onClose={close}
			title={t("channels:approve.title", { name: sender.sender_name || sender.peer_id })}
			subtitle={
				<span data-testid="approve-sender-identity">
					{sender.username ? `@${String(sender.username).replace(/^@/, "")} · ` : ""}
					{sender.peer_id}
				</span>
			}
			submitLabel={role.value === "operator" ? t("channels:senders.approveOperator") : t("channels:senders.approve")}
			busy={saving.value}
			errors={errors}
			onSubmit={approve}
		>
			<ChoiceCards<ApprovalRole>
				label={t("channels:approve.roleLabel")}
				layout="list"
				options={[
					{
						value: "guest",
						title: t("channels:senders.guest"),
						meta: t("channels:approve.chatOnly"),
						"data-testid": "approve-role-guest",
					},
					{
						value: "operator",
						title: t("channels:senders.operator"),
						meta: t("channels:approve.fullAccess"),
						"data-testid": "approve-role-operator",
					},
				]}
				value={role.value}
				onChange={(next) => {
					role.value = next;
				}}
			/>
			{!hasOperators && (
				<p className="text-xs text-ink-muted" data-testid="approve-first-operator-hint">
					<RichText text={t("channels:senders.noOperators")} />
				</p>
			)}
		</ChannelDialog>
	);
}
