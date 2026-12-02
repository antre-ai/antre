// ── Add Microsoft Teams modal ────────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect } from "preact/hooks";

import {
	addChannel,
	buildTeamsEndpoint,
	defaultTeamsBaseUrl,
	generateWebhookSecretHex,
	parseChannelConfigPatch,
	validateChannelFields,
} from "../../../channel-utils";
import { RichText } from "../../../components/RichText";
import { t } from "../../../i18n";
import { models as modelsSig } from "../../../stores/model-store";
import { targetValue } from "../../../typed-events";
import { ChannelType } from "../../../types";
import { copyToClipboard, Modal, showToast } from "../../../ui";
import {
	type ChannelConfig,
	ConnectionModeHint,
	loadChannels,
	showAddTeams,
	type TailscaleStatus,
} from "../../ChannelsPage";
import { AdvancedConfigPatchField, SharedChannelFields } from "../ChannelFields";

export function AddTeamsModal(): VNode {
	const error = useSignal("");
	const saving = useSignal(false);
	const addModel = useSignal("");
	const allowlistItems = useSignal<string[]>([]);
	const accountDraft = useSignal("");
	const webhookSecret = useSignal("");
	const baseUrlDraft = useSignal(defaultTeamsBaseUrl());
	const bootstrapEndpoint = useSignal("");
	const tsStatus = useSignal<TailscaleStatus | null>(null);
	const tsLoading = useSignal(true);
	const enablingFunnel = useSignal(false);
	const advancedConfigPatch = useSignal("");

	// Fetch Tailscale status on mount.
	useEffect(() => {
		fetch("/api/tailscale/status")
			.then((r) => (r.ok ? r.json() : null))
			.then((data: TailscaleStatus | null) => {
				tsStatus.value = data;
				tsLoading.value = false;
				if (data?.mode === "funnel" && data?.url) {
					baseUrlDraft.value = data.url.replace(/\/$/, "");
				}
			})
			.catch(() => {
				tsLoading.value = false;
			});
	}, []);

	function onEnableFunnel(): void {
		enablingFunnel.value = true;
		error.value = "";
		fetch("/api/tailscale/configure", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ mode: "funnel" }),
		})
			.then((r) => r.json())
			.then((data: TailscaleStatus & { ok?: boolean; error?: string }) => {
				enablingFunnel.value = false;
				if (data?.ok !== false && data?.url) {
					baseUrlDraft.value = data.url.replace(/\/$/, "");
					tsStatus.value = data;
					refreshBootstrapEndpoint();
				} else {
					error.value = data?.error || t("common:errors.funnelFailed");
				}
			})
			.catch((e: Error) => {
				enablingFunnel.value = false;
				error.value = t("channels:validation.tailscaleError", { error: e.message });
			});
	}

	function refreshBootstrapEndpoint(): void {
		if (!bootstrapEndpoint.value) return;
		bootstrapEndpoint.value = buildTeamsEndpoint(baseUrlDraft.value, accountDraft.value, webhookSecret.value);
	}

	function onBootstrapTeams(): void {
		const accountId = accountDraft.value.trim();
		if (!accountId) {
			error.value = t("channels:validation.appIdFirst");
			return;
		}
		let secret = webhookSecret.value.trim();
		if (!secret) {
			secret = generateWebhookSecretHex();
			webhookSecret.value = secret;
		}
		const endpoint = buildTeamsEndpoint(baseUrlDraft.value, accountId, secret);
		if (!endpoint) {
			error.value = t("channels:validation.publicUrl");
			return;
		}
		bootstrapEndpoint.value = endpoint;
		error.value = "";
		showToast(t("channels:teams.endpointGenerated"));
	}

	function copyBootstrapEndpoint(): void {
		if (!bootstrapEndpoint.value) return;
		copyToClipboard(bootstrapEndpoint.value, t("channels:validation.endpointCopied"));
	}

	function onSubmit(e: Event): void {
		e.preventDefault();
		const form = (e.target as HTMLElement).closest(".channel-form") as HTMLElement;
		const accountId = accountDraft.value.trim();
		const credential = (form.querySelector("[data-field=credential]") as HTMLInputElement).value.trim();
		const v = validateChannelFields(ChannelType.MsTeams, accountId, credential);
		if (!v.valid) {
			error.value = v.error;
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
			app_id: accountId,
			app_password: credential,
			dm_policy: (form.querySelector("[data-field=dmPolicy]") as HTMLSelectElement).value,
			mention_mode: (form.querySelector("[data-field=mentionMode]") as HTMLSelectElement).value,
			allowlist: allowlistItems.value,
		};
		if (webhookSecret.value.trim()) addConfig.webhook_secret = webhookSecret.value.trim();
		if (addModel.value) {
			addConfig.model = addModel.value;
			const found = modelsSig.value.find((x) => x.id === addModel.value);
			if (found?.provider) addConfig.model_provider = found.provider;
		}
		Object.assign(addConfig, advancedPatch.value);
		addChannel(ChannelType.MsTeams, accountId, addConfig).then((res: unknown) => {
			saving.value = false;
			const r = res as { ok?: boolean; error?: { message?: string; detail?: string } } | undefined;
			if (r?.ok) {
				showAddTeams.value = false;
				addModel.value = "";
				allowlistItems.value = [];
				accountDraft.value = "";
				webhookSecret.value = "";
				baseUrlDraft.value = defaultTeamsBaseUrl();
				bootstrapEndpoint.value = "";
				advancedConfigPatch.value = "";
				loadChannels();
			} else {
				error.value = r?.error?.message || r?.error?.detail || t("common:errors.connectChannelFailed");
			}
		});
	}

	return (
		<Modal
			show={showAddTeams.value}
			onClose={() => {
				showAddTeams.value = false;
			}}
			title={t("channels:page.connectTeams")}
		>
			<div className="channel-form">
				{!(tsLoading.value || (tsStatus.value?.mode === "funnel" && tsStatus.value?.url)) && (
					<div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs flex flex-col gap-2">
						<span className="font-medium text-[var(--text-strong)]">{t("channels:teams.publicUrlRequired")}</span>
						<span className="text-[var(--muted)]">{t("channels:teams.webhookHttps")}</span>
						{tsStatus.value?.installed && tsStatus.value?.tailscale_up ? (
							<div className="flex flex-col gap-2">
								<span className="text-[var(--muted)]">
									<RichText text={t("channels:teams.tailscaleConnected")} />
								</span>
								<button
									type="button"
									className="provider-btn provider-btn-sm"
									onClick={onEnableFunnel}
									disabled={enablingFunnel.value}
								>
									{enablingFunnel.value ? t("settings:notifications.enabling") : t("channels:teams.enableFunnel")}
								</button>
							</div>
						) : (
							<span className="text-[var(--muted)]">
								<RichText
									text={t("channels:teams.enableFunnelOr")}
									tags={{
										ngrok: (children, key) => (
											<a
												key={key}
												href="https://ngrok.com/"
												target="_blank"
												className="text-[var(--accent)] underline"
												rel="noopener"
											>
												{children}
											</a>
										),
										cf: (children, key) => (
											<a
												key={key}
												href="https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/"
												target="_blank"
												className="text-[var(--accent)] underline"
												rel="noopener"
											>
												{children}
											</a>
										),
									}}
								/>
							</span>
						)}
					</div>
				)}
				{tsStatus.value?.mode === "funnel" && tsStatus.value?.url && (
					<div className="rounded-md border border-green-500/30 bg-green-500/5 p-3 text-xs flex items-center gap-2">
						<span className="text-green-600">{"\u2713"}</span>
						<span className="text-[var(--muted)]">
							{t("channels:teams.funnelActive")} <strong>{tsStatus.value.url}</strong>
						</span>
					</div>
				)}
				<div className="channel-card">
					<div className="flex flex-col gap-1">
						<span className="text-xs font-medium text-[var(--text-strong)]">{t("channels:teams.guideTitle")}</span>
						<span className="text-xs font-medium text-[var(--text-strong)] opacity-70" style={{ fontSize: "10px" }}>
							{t("channels:teams.optionA")}
						</span>
						<div className="text-xs text-[var(--muted)]">
							<RichText
								text={t("channels:teams.a1")}
								tags={{
									link: (children, key) => (
										<a
											key={key}
											href="https://dev.teams.microsoft.com/bots"
											target="_blank"
											className="text-[var(--accent)] underline"
											rel="noopener"
										>
											{children}
										</a>
									),
								}}
							/>
						</div>
						<div className="text-xs text-[var(--muted)]">
							<RichText text={t("channels:teams.modalA2")} />
						</div>
						<div className="text-xs text-[var(--muted)]">
							<RichText text={t("channels:teams.modalA3")} />
						</div>
						<span
							className="text-xs font-medium text-[var(--text-strong)] opacity-70"
							style={{ fontSize: "10px", marginTop: "4px" }}
						>
							{t("channels:teams.optionB")}
						</span>
						<div className="text-xs text-[var(--muted)]">
							<RichText
								text={t("channels:teams.modalB1")}
								tags={{
									link: (children, key) => (
										<a
											key={key}
											href="https://portal.azure.com/#create/Microsoft.AzureBot"
											target="_blank"
											className="text-[var(--accent)] underline"
											rel="noopener"
										>
											{children}
										</a>
									),
								}}
							/>
						</div>
						<div className="text-xs text-[var(--muted)]">
							<RichText text={t("channels:teams.modalB2")} />
						</div>
						<div className="text-xs text-[var(--muted)]" style={{ marginTop: "4px" }}>
							<RichText text={t("channels:teams.thenGenerate")} />{" "}
							<a
								href="https://antre-ai.github.io/docs/teams"
								target="_blank"
								className="text-[var(--accent)] underline"
								rel="noopener"
							>
								{t("channels:teams.fullGuide")}
							</a>
						</div>
					</div>
				</div>
				<ConnectionModeHint type={ChannelType.MsTeams} />
				<label className="text-xs text-[var(--muted)]">{t("channels:teams.appId")}</label>
				<input
					data-field="accountId"
					type="text"
					placeholder={t("channels:teams.appIdPlaceholder")}
					value={accountDraft.value}
					onInput={(e) => {
						accountDraft.value = targetValue(e);
						refreshBootstrapEndpoint();
					}}
					className="channel-input"
				/>
				<label className="text-xs text-[var(--muted)]">{t("channels:teams.appPassword")}</label>
				<input
					data-field="credential"
					type="password"
					placeholder={t("channels:teams.clientSecretPlaceholder")}
					className="channel-input"
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="teams_app_password"
				/>
				<div>
					<label className="text-xs text-[var(--muted)]">
						{t("channels:teams.webhookSecret")}{" "}
						<span className="opacity-60">{t("channels:teams.webhookSecretHint")}</span>
					</label>
					<input
						type="text"
						placeholder={t("channels:teams.autoGenerate")}
						className="channel-input"
						value={webhookSecret.value}
						onInput={(e) => {
							webhookSecret.value = targetValue(e);
							refreshBootstrapEndpoint();
						}}
					/>
					<label className="text-xs text-[var(--muted)] mt-2">
						{t("channels:teams.publicBaseUrl")}{" "}
						<span className="opacity-60">{t("channels:teams.publicBaseUrlHint")}</span>
					</label>
					<input
						type="text"
						placeholder="https://bot.example.com"
						className="channel-input"
						value={baseUrlDraft.value}
						onInput={(e) => {
							baseUrlDraft.value = targetValue(e);
							refreshBootstrapEndpoint();
						}}
					/>
					<div className="flex gap-2 mt-2">
						<button
							type="button"
							className="provider-btn provider-btn-sm provider-btn-secondary"
							onClick={onBootstrapTeams}
						>
							{t("channels:teams.bootstrap")}
						</button>
						{bootstrapEndpoint.value && (
							<button
								type="button"
								className="provider-btn provider-btn-sm provider-btn-secondary"
								onClick={copyBootstrapEndpoint}
							>
								{t("channels:teams.copyEndpoint")}
							</button>
						)}
					</div>
					{bootstrapEndpoint.value && (
						<div className="mt-2 rounded-md border border-[var(--border)] bg-[var(--surface2)] p-2">
							<div className="text-xs text-[var(--muted)] mb-1">{t("channels:teams.endpointHint")}</div>
							<code className="text-xs block break-all select-all">{bootstrapEndpoint.value}</code>
						</div>
					)}
					<div className="text-[10px] text-[var(--muted)] mt-1 opacity-70">
						<RichText
							text={t("channels:teams.httpsLocal")}
							tags={{
								ngrok: (children, key) => (
									<a
										key={key}
										href="https://ngrok.com/"
										target="_blank"
										className="text-[var(--accent)] underline"
										rel="noopener"
									>
										{children}
									</a>
								),
								cf: (children, key) => (
									<a
										key={key}
										href="https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/"
										target="_blank"
										className="text-[var(--accent)] underline"
										rel="noopener"
									>
										{children}
									</a>
								),
							}}
						/>
					</div>
				</div>
				<SharedChannelFields addModel={addModel} allowlistItems={allowlistItems} />
				<AdvancedConfigPatchField
					value={advancedConfigPatch.value}
					onInput={(value) => {
						advancedConfigPatch.value = value;
					}}
				/>
				{error.value && <div className="text-xs text-[var(--error)] py-1">{error.value}</div>}
				<button className="provider-btn" onClick={onSubmit} disabled={saving.value}>
					{saving.value ? t("common:status.connecting") : t("channels:page.connectTeams")}
				</button>
			</div>
		</Modal>
	);
}
