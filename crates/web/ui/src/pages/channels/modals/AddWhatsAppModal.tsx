// ── Add WhatsApp modal ───────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";

import { Button } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { Notice } from "../../../components/ui/Notice";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { reasonOf } from "../../../refusal";
import { ChannelType } from "../../../types";
import { showToast } from "../../../ui";
import {
	type Channel,
	ConnectionModeHint,
	channels,
	finishDialog,
	finishWhatsAppPairing,
	loadChannels,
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

/** The next free name after this one: "main", "main-2", "main-3". */
function nextAccountId(accountId: string): string {
	const taken = channels.value.filter((ch) => ch.type === ChannelType.WhatsApp).map((ch) => ch.account_id);
	const stem = accountId.replace(/-\d+$/, "");
	let number = Number(accountId.slice(stem.length + 1) || 1);
	do number++;
	while (taken.includes(`${stem}-${number}`));
	return `${stem}-${number}`;
}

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
	accountId: string;
	reason: string;
	onStartAgain: () => void;
}

function PairingFailure({ accountId, reason, onStartAgain }: PairingFailureProps): VNode {
	return (
		<Notice
			tone="error"
			title={t("channels:whatsapp.pairingFailed")}
			details={reason}
			actions={
				<Button size="sm" icon="refresh" onClick={onStartAgain}>
					{t("channels:whatsapp.startAgain")}
				</Button>
			}
		>
			{t("channels:whatsapp.startAgainHint", { name: accountId })}
		</Notice>
	);
}

export function AddWhatsAppModal(): VNode {
	const form = useChannelForm(ChannelType.WhatsApp);
	const pairingStarted = useSignal(false);
	const dmPolicy = useSignal("open");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const qrPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

	function stopPolling(): void {
		if (qrPollRef.current) clearInterval(qrPollRef.current);
		qrPollRef.current = null;
	}

	useEffect(() => stopPolling, []);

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
			if (waPairingAccountId.value !== accountId) {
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

	/**
	 * The server keeps the files of an account locked after its removal, until it restarts: only another
	 * account can ask for a code. The one that failed has no phone, so it does not stay in the list.
	 */
	function onStartAgain(): void {
		const accountId = waPairingAccountId.value;
		if (!accountId) return;
		forgetPairing();
		accountDraft.value = nextAccountId(accountId);
		pairingStarted.value = false;
		void sendRpc("channels.remove", { type: ChannelType.WhatsApp, account_id: accountId }).then((res) => {
			if (!res?.ok) {
				showToast(t("channels:card.removeFailed", { name: accountId, reason: reasonOf(res?.error) }), "error");
			}
			loadChannels();
		});
	}

	if (pairingStarted.value) {
		return (
			<Dialog open onClose={onClose} title={t("channels:page.connectWhatsApp")}>
				{waPairingError.value ? (
					<PairingFailure
						accountId={waPairingAccountId.value || ""}
						reason={waPairingError.value}
						onStartAgain={onStartAgain}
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
			<DmPolicyField policy={dmPolicy} />
			<ChannelModelField model={form.model} account={form.account} />
			<SenderAllowlistField type={ChannelType.WhatsApp} items={allowlistItems} />
		</ConnectDialog>
	);
}
