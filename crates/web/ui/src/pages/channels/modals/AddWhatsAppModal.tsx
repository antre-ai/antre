// ── Add WhatsApp modal ───────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";

import { Button } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { Notice } from "../../../components/ui/Notice";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import {
	type Channel,
	ConnectionModeHint,
	finishDialog,
	finishWhatsAppPairing,
	loadChannels,
	removeChannel,
	showWhatsAppCode,
	waPairingAccountId,
	waPairingError,
	waQrData,
	waQrSvg,
} from "../../ChannelsPage";
import { GuideSteps } from "../ChannelDialog";
import { ChannelModelField, DmPolicyField, DraftField, SenderAllowlistField } from "../ChannelFields";
import { ConnectDialog } from "../ConnectDialog";
import { useChannelForm } from "../channel-form";
import { PairingCode } from "../PairingCode";

/** Reads the state of the account, in case an event was lost. */
async function followPairing(accountId: string): Promise<void> {
	const res = await sendRpc<{ channels?: Channel[] }>("channels.status", {});
	if (!res?.ok || waPairingAccountId.value !== accountId) return;
	const account = res.payload?.channels?.find((ch) => ch.type === ChannelType.WhatsApp && ch.account_id === accountId);
	if (!account) return;
	const { qr_data: code, qr_svg: svg } = account.extra ?? {};
	const failed = waPairingError.value !== null;
	if (account.status === "connected" || (waQrData.value && !code && !failed)) finishWhatsAppPairing(accountId);
	// The state still holds the code that was refused.
	else if (failed && !waQrData.value) waQrData.value = code || null;
	else showWhatsAppCode(code, svg);
}

interface PairingFailureProps {
	reason: string;
	starting: boolean;
	onStartAgain: () => void;
}

function PairingFailure({ reason, starting, onStartAgain }: PairingFailureProps): VNode {
	return (
		<Notice
			tone="error"
			title={t("channels:whatsapp.pairingFailed")}
			details={reason}
			actions={
				<Button size="sm" icon="refresh" busy={starting} onClick={onStartAgain}>
					{t("channels:whatsapp.startAgain")}
				</Button>
			}
		>
			{t("channels:whatsapp.startAgainHint")}
		</Notice>
	);
}

export function AddWhatsAppModal(): VNode {
	const form = useChannelForm(ChannelType.WhatsApp);
	const pairingStarted = useSignal(false);
	const startingAgain = useSignal(false);
	const dmPolicy = useSignal("allowlist");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const qrPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const closed = useRef(false);

	function stopPolling(): void {
		if (qrPollRef.current) clearInterval(qrPollRef.current);
		qrPollRef.current = null;
	}

	useEffect(
		() => () => {
			closed.current = true;
			stopPolling();
		},
		[],
	);

	function onStartPairing(): void {
		if (!form.check({})) return;
		const accountId = accountDraft.value.trim() || "main";
		waQrData.value = null;
		waQrSvg.value = null;
		waPairingError.value = null;
		waPairingAccountId.value = accountId;
		void form.connect(accountId, { dm_policy: dmPolicy.value, allowlist: allowlistItems.value }).then((added) => {
			if (!added) return;
			// Closed in the meantime: the channel is there, and waits for its phone.
			if (closed.current) {
				loadChannels();
				return;
			}
			pairingStarted.value = true;
			stopPolling();
			qrPollRef.current = setInterval(() => void followPairing(accountId), 2000);
		});
	}

	function forgetPairing(): void {
		stopPolling();
		waQrData.value = null;
		waQrSvg.value = null;
		waPairingError.value = null;
		waPairingAccountId.value = null;
	}

	function onClose(): void {
		forgetPairing();
		finishDialog(ChannelType.WhatsApp);
	}

	/** The server gives no new code to an account that it still has. */
	async function onStartAgain(): Promise<void> {
		const accountId = waPairingAccountId.value;
		if (!accountId) return;
		startingAgain.value = true;
		const removed = await removeChannel(ChannelType.WhatsApp, accountId);
		startingAgain.value = false;
		// Another dialog may be pairing the same account by now.
		if (!removed || closed.current) return;
		forgetPairing();
		pairingStarted.value = false;
	}

	if (pairingStarted.value) {
		return (
			<Dialog open onClose={onClose} title={t("channels:page.connectWhatsApp")}>
				{waPairingError.value ? (
					<PairingFailure
						reason={waPairingError.value}
						starting={startingAgain.value}
						onStartAgain={() => void onStartAgain()}
					/>
				) : (
					<>
						<PairingCode data={waQrData.value} svg={waQrSvg.value} />
						<p className="text-center text-xs text-ink-muted">
							{t("channels:whatsapp.qrRefresh")}
							<br />
							{t("channels:whatsapp.onlyNew")}
						</p>
					</>
				)}
			</Dialog>
		);
	}

	return (
		<ConnectDialog
			type={ChannelType.WhatsApp}
			title={t("channels:page.connectWhatsApp")}
			form={form}
			submitLabel={t("channels:whatsapp.startPairing")}
			onClose={onClose}
			onSubmit={onStartPairing}
		>
			<Notice tone="neutral" title={t("channels:whatsapp.linkTitle")}>
				<GuideSteps
					steps={[
						t("channels:whatsapp.modalStep1"),
						t("channels:whatsapp.step1"),
						t("channels:whatsapp.step2"),
						t("channels:whatsapp.step3"),
					]}
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.WhatsApp} />
			<DraftField label={t("channels:form.accountId")} data-field="accountId" placeholder="main" draft={accountDraft} />
			<DmPolicyField policy={dmPolicy} recommended />
			<ChannelModelField model={form.model} account={form.account} />
			<SenderAllowlistField type={ChannelType.WhatsApp} items={allowlistItems} />
		</ConnectDialog>
	);
}
