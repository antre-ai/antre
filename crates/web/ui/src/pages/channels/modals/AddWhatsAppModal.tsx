// ── Add WhatsApp modal ───────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import { addChannel, parseChannelConfigPatch } from "../../../channel-utils";
import { Button } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { Notice } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { ChannelType, type RpcError } from "../../../types";
import { showToast } from "../../../ui";
import {
	type Channel,
	type ChannelConfig,
	ConnectionModeHint,
	channels,
	finishWhatsAppPairing,
	loadChannels,
	showAddWhatsApp,
	showWhatsAppCode,
	waPairingAccountId,
	waPairingError,
	waQrData,
	waQrSvg,
} from "../../ChannelsPage";
import { ChannelDialog, GuideSteps } from "../ChannelDialog";
import {
	ADVANCED_FIELD,
	AdvancedConfigPatchField,
	applyModelToConfig,
	ChannelModelField,
	DmPolicyField,
	DraftField,
	SenderAllowlistField,
} from "../ChannelFields";
import { failureReason, useFormErrors } from "../form-errors";

// ── QR code display (WhatsApp pairing) ───────────────────────

function qrSvgObjectUrl(svg: string | null): string | null {
	if (!svg) return null;
	try {
		return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
	} catch (_err) {
		return null;
	}
}

interface QrCodeDisplayProps {
	data: string | null;
	svg: string | null;
}

function QrCodeDisplay({ data, svg }: QrCodeDisplayProps): VNode {
	const [svgUrl, setSvgUrl] = useState<string | null>(null);

	useEffect(() => {
		const nextUrl = qrSvgObjectUrl(svg);
		setSvgUrl(nextUrl);
		return () => {
			if (nextUrl) URL.revokeObjectURL(nextUrl);
		};
	}, [svg]);

	if (!data) return <Loading block label={t("channels:whatsapp.waitingQr")} />;

	return (
		<div className="flex flex-col items-center gap-3">
			{svgUrl ? (
				<img className="size-50 rounded-corner-m bg-paper p-3" src={svgUrl} alt={t("channels:whatsapp.qrAlt")} />
			) : (
				<code className="block max-h-44 overflow-hidden break-all font-code text-xs text-ink-muted">
					{data.substring(0, 200)}
				</code>
			)}
			<p className="text-center text-sm text-ink-muted">{t("channels:whatsapp.scanHint")}</p>
		</div>
	);
}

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
	const errors = useFormErrors();
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const pairingStarted = useSignal(false);
	const dmPolicy = useSignal("open");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const advancedConfigPatch = useSignal("");
	const qrPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const open = showAddWhatsApp.value;

	function stopPolling(): void {
		if (qrPollRef.current) clearInterval(qrPollRef.current);
		qrPollRef.current = null;
	}

	// The dialog also closes by itself, when the server says that the phone has paired.
	useEffect(() => {
		if (open) return;
		stopPolling();
		pairingStarted.value = false;
		addModel.value = "";
		addAccount.value = "";
		dmPolicy.value = "open";
		allowlistItems.value = [];
		accountDraft.value = "";
		advancedConfigPatch.value = "";
	}, [open]);
	useEffect(() => stopPolling, []);

	function onStartPairing(): void {
		const accountId = accountDraft.value.trim() || "main";
		const advancedPatch = parseChannelConfigPatch(advancedConfigPatch.value);
		if (!advancedPatch.ok) {
			errors.blame(ADVANCED_FIELD, advancedPatch.error);
			return;
		}
		errors.clear();
		saving.value = true;
		waQrData.value = null;
		waQrSvg.value = null;
		waPairingError.value = null;
		waPairingAccountId.value = accountId;

		const addConfig: ChannelConfig = {
			dm_policy: dmPolicy.value,
			allowlist: allowlistItems.value,
		};
		applyModelToConfig(addConfig, addModel.value, addAccount.value);
		Object.assign(addConfig, advancedPatch.value);
		addChannel(ChannelType.WhatsApp, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: RpcError } | undefined;
			if (r?.ok) {
				// Closed in the meantime: the channel is there, and waits for its phone.
				if (waPairingAccountId.value !== accountId) {
					loadChannels();
					return;
				}
				pairingStarted.value = true;
				stopPolling();
				qrPollRef.current = setInterval(() => void followPairing(accountId), 2000);
			} else {
				errors.refuse(failureReason(r?.error, t("common:errors.pairingStartFailed")));
			}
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
		showAddWhatsApp.value = false;
		forgetPairing();
		loadChannels();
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
				showToast(t("channels:card.removeFailed", { name: accountId, reason: failureReason(res?.error) }), "error");
			}
			loadChannels();
		});
	}

	if (pairingStarted.value) {
		return (
			<Dialog open={open} onClose={onClose} title={t("channels:page.connectWhatsApp")}>
				{waPairingError.value ? (
					<PairingFailure
						accountId={waPairingAccountId.value || ""}
						reason={waPairingError.value}
						onStartAgain={onStartAgain}
					/>
				) : (
					<>
						<QrCodeDisplay data={waQrData.value} svg={waQrSvg.value} />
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
		<ChannelDialog
			open={open}
			onClose={onClose}
			title={t("channels:page.connectWhatsApp")}
			submitLabel={saving.value ? t("channels:whatsapp.starting") : t("channels:whatsapp.startPairing")}
			busy={saving.value}
			errors={errors}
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
			<ChannelModelField model={addModel} account={addAccount} />
			<SenderAllowlistField type={ChannelType.WhatsApp} items={allowlistItems} />
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
