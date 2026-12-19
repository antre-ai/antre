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
import { useEffect } from "preact/hooks";
import { RichText } from "../../../components/RichText";
import { ChoiceCards } from "../../../components/ui/ChoiceCards";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import {
	loadChannels,
	loadSenders,
	pendingApproval,
	type SenderEntry,
	selectedSenderChannel,
} from "../../ChannelsPage";
import { ChannelDialog } from "../ChannelDialog";

type ApprovalRole = "guest" | "operator";

export function ApproveSenderModal(): VNode | null {
	const sender: SenderEntry | null = pendingApproval.value;
	const channel = selectedSenderChannel();
	const hasOperators = (channel?.config?.operators?.length ?? 0) > 0;
	const role = useSignal<ApprovalRole>("guest");
	const error = useSignal("");
	const saving = useSignal(false);

	// This component stays mounted and renders null while closed, so the default
	// must be chosen when the dialog opens — a mount-time initializer would be
	// computed before any channel is loaded and then never revisited.
	useEffect(() => {
		if (!sender) return;
		role.value = hasOperators ? "guest" : "operator";
		error.value = "";
		saving.value = false;
	}, [sender, hasOperators, role, error, saving]);

	if (!(sender && channel)) return null;

	// Operators are matched as exact platform IDs, so the operator grant needs
	// peer_id even when the allowlist entry is a username.
	const identifier = sender.username || sender.peer_id;

	function close(): void {
		pendingApproval.value = null;
		error.value = "";
		saving.value = false;
	}

	function approve(): void {
		if (!(sender && channel)) return;
		saving.value = true;
		error.value = "";
		sendRpc("channels.senders.approve", {
			type: channel.type,
			account_id: channel.account_id,
			identifier,
			peer_id: sender.peer_id,
			role: role.value,
		})
			.then((res) => {
				const r = res as { ok?: boolean; error?: { message?: string } } | undefined;
				if (!r?.ok) {
					error.value = r?.error?.message || t("common:errors.approvalFailed");
					saving.value = false;
					return;
				}
				close();
				loadSenders();
				loadChannels();
			})
			.catch((e: unknown) => {
				error.value = e instanceof Error ? e.message : String(e);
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
			error={error.value}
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
