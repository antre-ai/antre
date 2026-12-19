// ── Add WhatsApp modal ───────────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import { addChannel, parseChannelConfigPatch } from "../../../channel-utils";
import { Dialog } from "../../../components/ui/Dialog";
import { FormMessage, Notice } from "../../../components/ui/Notice";
import { Loading } from "../../../components/ui/States";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { ChannelType } from "../../../types";
import { showToast } from "../../../ui";
import {
	type Channel,
	type ChannelConfig,
	ConnectionModeHint,
	loadChannels,
	showAddWhatsApp,
	waPairingAccountId,
	waPairingError,
	waQrData,
	waQrSvg,
} from "../../ChannelsPage";
import { ChannelDialog, GuideSteps } from "../ChannelDialog";
import {
	AdvancedConfigPatchField,
	AllowlistField,
	applyModelToConfig,
	ChannelModelField,
	DmPolicyField,
	DraftField,
} from "../ChannelFields";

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
				<img className="channel-qr" src={svgUrl} alt={t("channels:whatsapp.qrAlt")} />
			) : (
				<code className="block max-h-44 overflow-hidden break-all font-code text-xs text-ink-muted">
					{data.substring(0, 200)}
				</code>
			)}
			<p className="text-center text-sm text-ink-muted">{t("channels:whatsapp.scanHint")}</p>
		</div>
	);
}

export function AddWhatsAppModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const addAccount = useSignal("");
	const pairingStarted = useSignal(false);
	const dmPolicy = useSignal("open");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const advancedConfigPatch = useSignal("");
	const qrPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

	function onStartPairing(): void {
		const accountId = accountDraft.value.trim() || "main";
		const advancedPatch = parseChannelConfigPatch(advancedConfigPatch.value);
		if (!advancedPatch.ok) {
			error.value = advancedPatch.error;
			return;
		}
		error.value = "";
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
			const r = res as { ok?: boolean; error?: { message?: string; detail?: string } } | undefined;
			if (r?.ok) {
				pairingStarted.value = true;
				// Poll channels.status as fallback for QR display and connection detection.
				if (qrPollRef.current) clearInterval(qrPollRef.current);
				qrPollRef.current = setInterval(async () => {
					try {
						const st = await sendRpc<{ channels?: Channel[] }>("channels.status", {});
						if (!st?.ok) return;
						const ch = (st.payload?.channels || []).find(
							(c) => c.type === ChannelType.WhatsApp && c.account_id === accountId,
						);
						if (!ch) return;
						if (ch.status === "connected" || (waQrData.value && !ch.extra?.qr_data)) {
							clearInterval(qrPollRef.current!);
							qrPollRef.current = null;
							showToast(t("channels:page.whatsappConnected"));
							showAddWhatsApp.value = false;
							waPairingAccountId.value = null;
							waQrData.value = null;
							waQrSvg.value = null;
							loadChannels();
							return;
						}
						if (ch.extra?.qr_data) {
							waQrData.value = ch.extra.qr_data;
							if (ch.extra.qr_svg) waQrSvg.value = ch.extra.qr_svg;
						}
					} catch (_e) {
						/* ignore */
					}
				}, 2000);
			} else {
				error.value = r?.error?.message || r?.error?.detail || t("common:errors.pairingStartFailed");
			}
		});
	}

	function onClose(): void {
		if (qrPollRef.current) {
			clearInterval(qrPollRef.current);
			qrPollRef.current = null;
		}
		showAddWhatsApp.value = false;
		pairingStarted.value = false;
		waQrData.value = null;
		waQrSvg.value = null;
		waPairingError.value = null;
		waPairingAccountId.value = null;
		dmPolicy.value = "open";
		allowlistItems.value = [];
		accountDraft.value = "";
		advancedConfigPatch.value = "";
		loadChannels();
	}

	if (pairingStarted.value) {
		return (
			<Dialog open={showAddWhatsApp.value} onClose={onClose} title={t("channels:page.connectWhatsApp")}>
				{waPairingError.value ? (
					<FormMessage error={waPairingError.value} />
				) : (
					<QrCodeDisplay data={waQrData.value} svg={waQrSvg.value} />
				)}
				<p className="text-center text-xs text-ink-muted">
					{t("channels:whatsapp.qrRefresh")}
					<br />
					{t("channels:whatsapp.onlyNew")}
				</p>
			</Dialog>
		);
	}

	return (
		<ChannelDialog
			open={showAddWhatsApp.value}
			onClose={onClose}
			title={t("channels:page.connectWhatsApp")}
			submitLabel={saving.value ? t("channels:whatsapp.starting") : t("channels:whatsapp.startPairing")}
			busy={saving.value}
			error={error.value}
			onSubmit={onStartPairing}
		>
			<Notice tone="neutral" title={t("channels:whatsapp.linkTitle")}>
				<GuideSteps
					steps={[
						t("channels:whatsapp.modalStep1"),
						t("channels:whatsapp.step1"),
						t("channels:whatsapp.modalStep3"),
						t("channels:whatsapp.modalStep4"),
					]}
				/>
			</Notice>
			<ConnectionModeHint type={ChannelType.WhatsApp} />
			<DraftField label={t("channels:form.accountId")} data-field="accountId" placeholder="main" draft={accountDraft} />
			<DmPolicyField policy={dmPolicy} openFirst />
			<ChannelModelField model={addModel} account={addAccount} />
			<AllowlistField label={t("channels:form.dmAllowlistLabel")} items={allowlistItems} />
			<AdvancedConfigPatchField patch={advancedConfigPatch} />
		</ChannelDialog>
	);
}
