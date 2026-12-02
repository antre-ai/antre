// ── Channel form sub-components for onboarding ───────────────
//
// Shared helpers and simple channel forms (Telegram, Discord, Nostr).
// Complex forms (Matrix, WhatsApp, Slack, Teams) live in ChannelStep.tsx.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import {
	addChannel,
	channelStorageNote,
	deriveSignalAccountId,
	parseChannelConfigPatch,
	validateChannelFields,
} from "../../channel-utils";
import { RichText } from "../../components/RichText";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import { ErrorPanel } from "../shared";

// ── Types ───────────────────────────────────────────────────

export interface ChannelFormProps {
	onConnected: (name: string, type: string) => void;
	error: string | null;
	setError: (e: string | null) => void;
}

// ── Shared components ───────────────────────────────────────

export function ChannelStorageNotice(): VNode {
	return (
		<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)]">
			<span className="font-medium text-[var(--text-strong)]">{t("channels:form.storageNote")}</span>{" "}
			{channelStorageNote()}
		</div>
	);
}

interface AdvancedConfigPatchFieldProps {
	value: string;
	onInput: (v: string) => void;
}

export function AdvancedConfigPatchField({ value, onInput }: AdvancedConfigPatchFieldProps): VNode {
	return (
		<details className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3">
			<summary className="cursor-pointer text-xs font-medium text-[var(--text-strong)]">
				{t("channels:form.advancedTitle")}
			</summary>
			<div className="mt-3 flex flex-col gap-2">
				<div className="text-xs text-[var(--muted)]">{t("channels:form.advancedHint")}</div>
				<div>
					<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.advancedLabel")}</label>
					<textarea
						name="channel_advanced_config"
						className="provider-key-input w-full min-h-[140px] font-mono text-xs"
						value={value}
						onInput={(e) => onInput(targetValue(e))}
						placeholder={'{"reply_to_message": true}'}
					/>
				</div>
			</div>
		</details>
	);
}

// ── Channel type selector ───────────────────────────────────

interface ChannelTypeSelectorProps {
	onSelect: (type: string) => void;
	offered: Set<string>;
}

export function ChannelTypeSelector({ onSelect, offered }: ChannelTypeSelectorProps): VNode {
	const channelOptions: [string, string, string][] = (
		[
			["telegram", "icon-telegram", "Telegram"],
			["whatsapp", "icon-whatsapp", "WhatsApp"],
			["msteams", "icon-msteams", "Microsoft Teams"],
			["discord", "icon-discord", "Discord"],
			["slack", "icon-slack", "Slack"],
			["matrix", "icon-matrix", "Matrix"],
			["nostr", "icon-nostr", "Nostr"],
			["signal", "icon-signal", "Signal"],
		] as [string, string, string][]
	).filter(([type]) => offered.has(type));

	return (
		<div className="grid grid-cols-2 gap-3 md:grid-cols-3" data-testid="channel-type-selector">
			{channelOptions.map(([type, iconClass, label]) => (
				<button
					key={type}
					type="button"
					className="backend-card w-full min-h-[120px] items-center justify-center gap-4 px-4 py-8 text-center"
					onClick={() => onSelect(type)}
				>
					<span className={`icon icon-xl ${iconClass}`} />
					<span className="text-sm font-medium text-[var(--text-strong)]">{label}</span>
				</button>
			))}
		</div>
	);
}

// ── Channel success display ─────────────────────────────────

export function channelDisplayLabel(type: string): string {
	if (type === "msteams") return "Microsoft Teams";
	if (type === "discord") return "Discord";
	if (type === "slack") return "Slack";
	if (type === "whatsapp") return "WhatsApp";
	if (type === "matrix") return "Matrix";
	if (type === "nostr") return "Nostr";
	if (type === "signal") return "Signal";
	return "Telegram";
}

export function ChannelSuccess({
	channelName,
	channelType: type,
	onAnother,
}: {
	channelName: string;
	channelType: string;
	onAnother: () => void;
}): VNode {
	const label = channelDisplayLabel(type);
	return (
		<div className="flex flex-col gap-3">
			<div className="rounded-md border border-[var(--ok)] bg-[var(--surface)] p-4 flex gap-3 items-center">
				<span className="icon icon-lg icon-check-circle shrink-0" style="color:var(--ok)" />
				<div>
					<div className="text-sm font-medium text-[var(--text-strong)]">{t("channels:form.connected")}</div>
					<div className="text-xs text-[var(--muted)] mt-0.5">
						{t("channels:form.connectedDetail", { name: channelName, label })}
					</div>
				</div>
			</div>
			{type === "discord" && (
				<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-1.5">
					<span className="font-medium text-[var(--text-strong)]">{t("channels:form.nextSteps")}</span>
					<span>
						&bull;{" "}
						<RichText
							text={t("channels:form.discordInvite")}
							tags={{
								link: (children, key) => (
									<a
										key={key}
										href="https://discord.com/developers/applications"
										target="_blank"
										rel="noopener"
										className="text-[var(--accent)] underline"
									>
										{children}
									</a>
								),
							}}
						/>
					</span>
					<span>
						&bull; <RichText text={t("channels:form.discordDm")} />
					</span>
					<span>
						&bull; <RichText text={t("channels:form.discordServer")} />
					</span>
				</div>
			)}
			<button
				type="button"
				className="text-xs text-[var(--accent)] cursor-pointer bg-transparent border-none underline self-start"
				onClick={onAnother}
			>
				{t("channels:form.connectAnother")}
			</button>
		</div>
	);
}

// ── Telegram form ───────────────────────────────────────────

export function TelegramForm({ onConnected, error, setError }: ChannelFormProps): VNode {
	const [accountId, setAccountId] = useState("");
	const [token, setToken] = useState("");
	const [dmPolicy, setDmPolicy] = useState("allowlist");
	const [allowlist, setAllowlist] = useState("");
	const [advancedConfig, setAdvancedConfig] = useState("");
	const [saving, setSaving] = useState(false);

	function onSubmit(e: Event): void {
		e.preventDefault();
		const v = validateChannelFields("telegram", accountId, token);
		if (!v.valid) {
			setError(v.error);
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		if (!advancedPatch.ok) {
			setError(advancedPatch.error);
			return;
		}
		setError(null);
		setSaving(true);
		const allowlistEntries = allowlist
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
		const config: Record<string, unknown> = {
			token: token.trim(),
			dm_policy: dmPolicy,
			mention_mode: "mention",
			allowlist: allowlistEntries,
		};
		Object.assign(config, advancedPatch.value);
		(
			addChannel("telegram", accountId.trim(), config) as Promise<{
				ok?: boolean;
				error?: { message?: string; detail?: string };
			}>
		).then((res) => {
			setSaving(false);
			if (res?.ok) {
				onConnected(accountId.trim(), "telegram");
			} else {
				setError((res?.error && (res.error.message || res.error.detail)) || t("channels:add.failedToConnect"));
			}
		});
	}

	return (
		<form onSubmit={onSubmit} className="flex flex-col gap-3">
			<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-1">
				<span className="font-medium text-[var(--text-strong)]">{t("channels:add.helpHeading")}</span>
				<span>
					<RichText
						text={t("channels:telegram.step1")}
						tags={{
							link: (children, key) => (
								<a
									key={key}
									href="https://t.me/BotFather"
									target="_blank"
									rel="noopener"
									className="text-[var(--accent)] underline"
								>
									{children}
								</a>
							),
						}}
					/>
				</span>
				<span>{t("onboarding:channel.step2")}</span>
				<span>{t("onboarding:channel.step3")}</span>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:add.botUsernameLabel")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={accountId}
					onInput={(e) => setAccountId(targetValue(e))}
					placeholder={t("channels:add.botUsernamePlaceholder")}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="telegram_bot_username"
					autoFocus
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:add.botTokenLabel")}</label>
				<input
					type="password"
					className="provider-key-input w-full"
					value={token}
					onInput={(e) => setToken(targetValue(e))}
					placeholder="123456:ABC-DEF..."
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="telegram_bot_token"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.dmPolicyLabel")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={dmPolicy}
					onChange={(e) => setDmPolicy(targetValue(e))}
				>
					<option value="allowlist">{t("channels:form.dmAllowlistRecommended")}</option>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("onboarding:channel.telegramUsernames")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={allowlist}
					onInput={(e) => setAllowlist(targetValue(e))}
					placeholder="your_username"
					style="resize:vertical;font-family:var(--font-body);"
				/>
				<div className="text-xs text-[var(--muted)] mt-1">{t("onboarding:channel.usernameHint")}</div>
			</div>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<button type="submit" className="provider-btn" disabled={saving}>
				{saving ? t("common:status.connecting") : t("channels:add.connectBtn")}
			</button>
		</form>
	);
}

// ── Discord form ────────────────────────────────────────────

function discordInviteUrl(token: string): string {
	if (!token) return "";
	const parts = token.split(".");
	if (parts.length < 3) return "";
	try {
		const id = atob(parts[0]);
		if (!/^\d+$/.test(id)) return "";
		return `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot&permissions=100352`;
	} catch {
		return "";
	}
}

export function DiscordForm({ onConnected, error, setError }: ChannelFormProps): VNode {
	const [accountId, setAccountId] = useState("");
	const [token, setToken] = useState("");
	const [dmPolicy, setDmPolicy] = useState("allowlist");
	const [allowlist, setAllowlist] = useState("");
	const [channelPatterns, setChannelPatterns] = useState("");
	const [advancedConfig, setAdvancedConfig] = useState("");
	const [saving, setSaving] = useState(false);

	function onSubmit(e: Event): void {
		e.preventDefault();
		const v = validateChannelFields("discord", accountId, token);
		if (!v.valid) {
			setError(v.error);
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		if (!advancedPatch.ok) {
			setError(advancedPatch.error);
			return;
		}
		setError(null);
		setSaving(true);
		const allowlistEntries = allowlist
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
		const patternEntries = channelPatterns
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
		const config: Record<string, unknown> = {
			token: token.trim(),
			dm_policy: dmPolicy,
			mention_mode: "mention",
			allowlist: allowlistEntries,
		};
		if (patternEntries.length > 0) config.channel_name_patterns = patternEntries;
		Object.assign(config, advancedPatch.value);
		(
			addChannel("discord", accountId.trim(), config) as Promise<{
				ok?: boolean;
				error?: { message?: string; detail?: string };
			}>
		).then((res) => {
			setSaving(false);
			if (res?.ok) {
				onConnected(accountId.trim(), "discord");
			} else {
				setError((res?.error && (res.error.message || res.error.detail)) || t("channels:add.failedToConnect"));
			}
		});
	}

	const inviteUrl = discordInviteUrl(token);

	return (
		<form onSubmit={onSubmit} className="flex flex-col gap-3">
			<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-1">
				<span className="font-medium text-[var(--text-strong)]">{t("channels:discord.guideTitle")}</span>
				<span>
					<RichText
						text={t("channels:discord.step1")}
						tags={{
							link: (children, key) => (
								<a
									key={key}
									href="https://discord.com/developers/applications"
									target="_blank"
									rel="noopener"
									className="text-[var(--accent)] underline"
								>
									{children}
								</a>
							),
						}}
					/>
				</span>
				<span>{t("channels:discord.step2")}</span>
				<span>
					<RichText text={t("channels:discord.step3")} />
				</span>
				<span>{t("channels:discord.step4")}</span>
				<span>{t("channels:discord.step5")}</span>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.accountId")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={accountId}
					onInput={(e) => setAccountId(targetValue(e))}
					placeholder={t("channels:discord.accountIdPlaceholder")}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="discord_account_id"
					autoFocus
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:discord.botToken")}</label>
				<input
					type="password"
					className="provider-key-input w-full"
					value={token}
					onInput={(e) => setToken(targetValue(e))}
					placeholder={t("channels:discord.botTokenPlaceholder")}
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="discord_bot_token"
				/>
			</div>
			{inviteUrl && (
				<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-2.5 text-xs flex flex-col gap-1">
					<span className="font-medium text-[var(--text-strong)]">{t("channels:discord.inviteTitle")}</span>
					<span className="text-[var(--muted)]">{t("channels:discord.inviteHint")}</span>
					<a href={inviteUrl} target="_blank" rel="noopener" className="text-[var(--accent)] underline break-all">
						{inviteUrl}
					</a>
				</div>
			)}
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.dmPolicyLabel")}</label>
				<select
					className="provider-key-input w-full cursor-pointer"
					value={dmPolicy}
					onChange={(e) => setDmPolicy(targetValue(e))}
				>
					<option value="allowlist">{t("channels:form.dmAllowlistRecommended")}</option>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:discord.allowedUsers")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={allowlist}
					onInput={(e) => setAllowlist(targetValue(e))}
					placeholder="your_username"
					style="resize:vertical;font-family:var(--font-body);"
				/>
				<div className="text-xs text-[var(--muted)] mt-1">{t("channels:discord.allowedUsersHint")}</div>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:discord.channelPatterns")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={channelPatterns}
					onInput={(e) => setChannelPatterns(targetValue(e))}
					placeholder="ticket-*"
					style="resize:vertical;font-family:var(--font-body);"
				/>
				<div className="text-xs text-[var(--muted)] mt-1">{t("channels:discord.channelPatternsHint")}</div>
			</div>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <ErrorPanel message={error} />}
			<button type="submit" className="provider-btn" disabled={saving}>
				{saving ? t("common:status.connecting") : t("channels:add.connectBtn")}
			</button>
		</form>
	);
}

// ── Nostr form ──────────────────────────────────────────────

export function NostrForm({ onConnected, error, setError }: ChannelFormProps): VNode {
	const [accountId, setAccountId] = useState("");
	const [secretKey, setSecretKey] = useState("");
	const [relays, setRelays] = useState("wss://relay.damus.io, wss://relay.nostr.band, wss://nos.lol");
	const [dmPolicy, setDmPolicy] = useState("allowlist");
	const [allowlist, setAllowlist] = useState("");
	const [advancedConfig, setAdvancedConfig] = useState("");
	const [saving, setSaving] = useState(false);

	function onSubmit(e: Event): void {
		e.preventDefault();
		if (!accountId.trim()) {
			setError(t("channels:form.accountIdRequired"));
			return;
		}
		if (!secretKey.trim()) {
			setError(t("channels:nostr.secretKeyRequired"));
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		if (!advancedPatch.ok) {
			setError(advancedPatch.error);
			return;
		}
		setError(null);
		setSaving(true);
		const relayList = relays
			.split(",")
			.map((r) => r.trim())
			.filter(Boolean);
		const allowlistEntries = allowlist
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
		const config: Record<string, unknown> = {
			secret_key: secretKey.trim(),
			relays: relayList,
			dm_policy: dmPolicy,
			allowed_pubkeys: allowlistEntries,
		};
		Object.assign(config, advancedPatch.value);
		(
			addChannel("nostr", accountId.trim(), config) as Promise<{
				ok?: boolean;
				error?: { message?: string; detail?: string };
			}>
		).then((res) => {
			setSaving(false);
			if (res?.ok) {
				onConnected(accountId.trim(), "nostr");
			} else {
				setError((res?.error && (res.error.message || res.error.detail)) || t("channels:form.connectFailed"));
			}
		});
	}

	return (
		<form onSubmit={onSubmit} className="flex flex-col gap-3">
			<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-1">
				<span className="font-medium text-[var(--text-strong)]">{t("channels:nostr.guideTitle")}</span>
				<span>{t("channels:nostr.step1")}</span>
				<span>{t("channels:nostr.step2")}</span>
				<span>{t("channels:nostr.step3")}</span>
				<span>{t("channels:nostr.step4")}</span>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.accountId")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={accountId}
					onInput={(e) => setAccountId(targetValue(e))}
					placeholder={t("channels:nostr.accountIdPlaceholder")}
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="nostr_account_id"
					autoFocus
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:nostr.secretKey")}</label>
				<input
					type="password"
					className="provider-key-input w-full"
					value={secretKey}
					onInput={(e) => setSecretKey(targetValue(e))}
					placeholder={t("channels:nostr.secretKeyPlaceholder")}
					autoComplete="new-password"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="nostr_secret_key"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:nostr.relays")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={relays}
					onInput={(e) => setRelays(targetValue(e))}
					placeholder="wss://relay.damus.io, wss://nos.lol"
					name="nostr_relays"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.dmPolicyLabel")}</label>
				<select className="channel-select w-full" value={dmPolicy} onChange={(e) => setDmPolicy(targetValue(e))}>
					<option value="allowlist">{t("channels:form.dmPolicyAllowlist")}</option>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:nostr.allowedKeys")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={3}
					value={allowlist}
					onInput={(e) => setAllowlist(targetValue(e))}
					placeholder={"npub1abc123...\nnpub1def456..."}
					name="nostr_allowed_pubkeys"
				/>
			</div>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <div className="text-xs text-[var(--error)]">{error}</div>}
			<button type="submit" className="provider-btn self-start" disabled={saving}>
				{saving ? t("common:status.connecting") : t("channels:nostr.connect")}
			</button>
		</form>
	);
}

// ── Signal form ──────────────────────────────────────────────

export function SignalForm({ onConnected, error, setError }: ChannelFormProps): VNode {
	const [account, setAccount] = useState("");
	const [httpUrl, setHttpUrl] = useState("http://127.0.0.1:8080");
	const [dmPolicy, setDmPolicy] = useState("allowlist");
	const [groupPolicy, setGroupPolicy] = useState("disabled");
	const [allowlist, setAllowlist] = useState("");
	const [groupAllowlist, setGroupAllowlist] = useState("");
	const [advancedConfig, setAdvancedConfig] = useState("");
	const [saving, setSaving] = useState(false);

	function splitLines(value: string): string[] {
		return value
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
	}

	function onSubmit(e: Event): void {
		e.preventDefault();
		if (!account.trim()) {
			setError(t("channels:signal.accountRequired"));
			return;
		}
		if (!httpUrl.trim()) {
			setError(t("channels:signal.daemonRequired"));
			return;
		}
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		if (!advancedPatch.ok) {
			setError(advancedPatch.error);
			return;
		}
		setError(null);
		setSaving(true);
		const accountId = deriveSignalAccountId(account);
		const config: Record<string, unknown> = {
			http_url: httpUrl.trim(),
			dm_policy: dmPolicy,
			allowlist: splitLines(allowlist),
			group_policy: groupPolicy,
			group_allowlist: splitLines(groupAllowlist),
			mention_mode: "mention",
			account: account.trim(),
		};
		Object.assign(config, advancedPatch.value);
		(
			addChannel("signal", accountId, config) as Promise<{
				ok?: boolean;
				error?: { message?: string; detail?: string };
			}>
		).then((res) => {
			setSaving(false);
			if (res?.ok) {
				onConnected(accountId, "signal");
			} else {
				setError((res?.error && (res.error.message || res.error.detail)) || t("channels:signal.connectFailed"));
			}
		});
	}

	return (
		<form onSubmit={onSubmit} className="flex flex-col gap-3">
			<div className="rounded-md border border-[var(--border)] bg-[var(--surface2)] p-3 text-xs text-[var(--muted)] flex flex-col gap-1">
				<span className="font-medium text-[var(--text-strong)]">{t("channels:signal.requires")}</span>
				{/* biome-ignore lint: single-line keeps whitespace intact */}
				<span>
					<RichText
						text={t("channels:signal.intro")}
						tags={{
							link: (children, key) => (
								<a
									key={key}
									href="https://github.com/AsamK/signal-cli"
									target="_blank"
									rel="noopener noreferrer"
									className="underline text-[var(--text-strong)]"
								>
									{children}
								</a>
							),
						}}
					/>
				</span>
				<code className="text-[10px] bg-[var(--surface1)] px-1.5 py-0.5 rounded mt-0.5">
					signal-cli daemon --http localhost:8080
				</code>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:signal.account")}</label>
				<input
					type="text"
					className="provider-key-input w-full"
					value={account}
					onInput={(e) => setAccount(targetValue(e))}
					placeholder="+15551234567"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellcheck={false}
					name="signal_account"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:signal.daemonUrl")}</label>
				<input
					type="url"
					className="provider-key-input w-full"
					value={httpUrl}
					onInput={(e) => setHttpUrl(targetValue(e))}
					placeholder="http://127.0.0.1:8080"
					name="signal_http_url"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:form.dmPolicyLabel")}</label>
				<select className="channel-select w-full" value={dmPolicy} onChange={(e) => setDmPolicy(targetValue(e))}>
					<option value="allowlist">{t("channels:form.dmPolicyAllowlist")}</option>
					<option value="open">{t("channels:form.dmPolicyOpen")}</option>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:signal.groupPolicy")}</label>
				<select className="channel-select w-full" value={groupPolicy} onChange={(e) => setGroupPolicy(targetValue(e))}>
					<option value="disabled">{t("channels:form.dmPolicyDisabled")}</option>
					<option value="allowlist">{t("channels:form.dmPolicyAllowlist")}</option>
					<option value="open">{t("channels:signal.groupOpen")}</option>
				</select>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:signal.dmAllowlist")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={allowlist}
					onInput={(e) => setAllowlist(targetValue(e))}
					placeholder={"+15551234567\n550e8400-e29b-41d4-a716-446655440000"}
					name="signal_allowlist"
				/>
			</div>
			<div>
				<label className="text-xs text-[var(--muted)] mb-1 block">{t("channels:signal.groupAllowlist")}</label>
				<textarea
					className="provider-key-input w-full"
					rows={2}
					value={groupAllowlist}
					onInput={(e) => setGroupAllowlist(targetValue(e))}
					placeholder={t("channels:signal.groupIdPlaceholder")}
					name="signal_group_allowlist"
				/>
			</div>
			<AdvancedConfigPatchField value={advancedConfig} onInput={setAdvancedConfig} />
			{error && <div className="text-xs text-[var(--error)]">{error}</div>}
			<button type="submit" className="provider-btn self-start" disabled={saving}>
				{saving ? t("common:status.connecting") : t("channels:signal.connect")}
			</button>
		</form>
	);
}
