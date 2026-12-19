// ── Channel form sub-components for onboarding ───────────────
//
// Shared helpers and simple channel forms (Telegram, Discord, Nostr).
// Complex forms (Matrix, WhatsApp, Slack, Teams) live in ChannelStep.tsx.

import type { ComponentChildren, VNode } from "preact";
import { useState } from "preact/hooks";
import { addChannel, channelStorageNote, deriveSignalAccountId, parseChannelConfigPatch } from "../../channel-utils";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { ActionCards } from "../../components/ui/ChoiceCards";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { Disclosure } from "../../components/ui/Disclosure";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { TextField } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { SelectField } from "../../components/ui/Select";
import { Steps } from "../../components/ui/Steps";
import { TextAreaField } from "../../components/ui/Textarea";
import { t } from "../../i18n";
import { useFieldErrors } from "../field-errors";
import { ErrorPanel } from "../shared";

// ── Types ───────────────────────────────────────────────────

export interface ChannelFormProps {
	onConnected: (name: string, type: string) => void;
	error: string | null;
	setError: (e: string | null) => void;
}

// ── Shared components ───────────────────────────────────────

/** For an id or a token: the browser must not complete, capitalize or correct it. */
export const VERBATIM = {
	autoComplete: "off",
	autoCapitalize: "none",
	autoCorrect: "off",
	spellcheck: false,
} as const;

export const VERBATIM_SECRET = { ...VERBATIM, autoComplete: "new-password" } as const;

/** Where the channels are kept, for those who edit `antre.toml` by hand. */
export function ChannelStorageDetails(): VNode {
	return (
		<Disclosure label={t("onboarding:channel.storageTitle")} className="text-small text-ink-muted">
			<p className="wrap-anywhere">{channelStorageNote()}</p>
		</Disclosure>
	);
}

interface GuideTextProps {
	text: string;
	/** Where the `<link>` of the text leads. */
	href?: string;
}

/** One instruction of a guide. Some of these texts have their number typed in them, and `Steps` draws its own. */
export function GuideText({ text, href }: GuideTextProps): VNode {
	return (
		<RichText
			text={text.replace(/^\d+\.\s*/, "")}
			tags={
				href
					? {
							link: (children, key) => (
								<ExternalLink key={key} href={href}>
									{children}
								</ExternalLink>
							),
						}
					: undefined
			}
		/>
	);
}

interface GuideProps {
	title: string;
	steps: readonly ComponentChildren[];
	/** After the steps. */
	children?: ComponentChildren;
	"data-testid"?: string;
}

/** How to get what the form asks for. */
export function Guide({ title, steps, children, ...rest }: GuideProps): VNode {
	return (
		<Notice {...rest} tone="neutral" title={title}>
			<Steps steps={steps} />
			{children}
		</Notice>
	);
}

interface DmPolicyFieldProps {
	value: string;
	onChange: (policy: string) => void;
	/** Says which policy is recommended. */
	recommended?: boolean;
}

export function DmPolicyField({ value, onChange, recommended }: DmPolicyFieldProps): VNode {
	return (
		<SelectField
			label={t("channels:form.dmPolicyLabel")}
			value={value}
			onChange={onChange}
			options={[
				{
					value: "allowlist",
					label: recommended ? t("channels:form.dmAllowlistRecommended") : t("channels:form.dmPolicyAllowlist"),
				},
				{ value: "open", label: t("channels:form.dmPolicyOpen") },
				{ value: "disabled", label: t("channels:form.dmPolicyDisabled") },
			]}
		/>
	);
}

export const ADVANCED_CONFIG = "channel_advanced_config";

interface AdvancedConfigPatchFieldProps {
	name: string;
	value: string;
	error: string | null;
	onInput: (v: string) => void;
}

export function AdvancedConfigPatchField(field: AdvancedConfigPatchFieldProps): VNode {
	return (
		<Disclosure label={t("channels:form.advancedTitle")}>
			<TextAreaField
				{...field}
				label={t("channels:form.advancedLabel")}
				hint={t("channels:form.advancedHint")}
				mono
				rows={6}
				placeholder={'{"reply_to_message": true}'}
			/>
		</Disclosure>
	);
}

interface ConnectButtonProps {
	saving: boolean;
	/** While it runs; "Connecting…" by default. */
	savingLabel?: string;
	children: ComponentChildren;
}

/** Sends the form of a channel. */
export function ConnectButton({ saving, savingLabel, children }: ConnectButtonProps): VNode {
	return (
		<Button type="submit" variant="primary" size="lg" block busy={saving}>
			{saving ? (savingLabel ?? t("common:status.connecting")) : children}
		</Button>
	);
}

// ── Channel type selector ───────────────────────────────────

interface ChannelTypeSelectorProps {
	onSelect: (type: string) => void;
	offered: Set<string>;
}

export function ChannelTypeSelector({ onSelect, offered }: ChannelTypeSelectorProps): VNode {
	const types = ["telegram", "whatsapp", "msteams", "discord", "slack", "matrix", "nostr", "signal"];
	return (
		<ActionCards
			data-testid="channel-type-selector"
			label={t("onboarding:channel.title")}
			onSelect={onSelect}
			options={types
				.filter((type) => offered.has(type))
				.map((type) => ({
					value: type,
					title: channelDisplayLabel(type),
					icon: <span className={`icon icon-xl icon-${type}`} aria-hidden="true" />,
				}))}
		/>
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
		<>
			<Notice tone="ok" title={t("channels:form.connected")}>
				{t("channels:form.connectedDetail", { name: channelName, label })}
			</Notice>
			{type === "discord" && (
				<Notice tone="neutral" title={t("channels:form.nextSteps")}>
					<ul className="flex list-disc flex-col gap-1 pl-4">
						<li>
							<GuideText text={t("channels:form.discordInvite")} href="https://discord.com/developers/applications" />
						</li>
						<li>
							<GuideText text={t("channels:form.discordDm")} />
						</li>
						<li>
							<GuideText text={t("channels:form.discordServer")} />
						</li>
					</ul>
				</Notice>
			)}
			<Button variant="link" className="self-start" onClick={onAnother}>
				{t("channels:form.connectAnother")}
			</Button>
		</>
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
	const { field, accept } = useFieldErrors();

	function onSubmit(e: Event): void {
		e.preventDefault();
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		setError(null);
		const right = accept(e.currentTarget as HTMLFormElement, {
			telegram_bot_username: accountId.trim() ? null : t("onboarding:channel.botUsernameRequired"),
			telegram_bot_token: token.trim() ? null : t("channels:slack.botTokenRequired"),
			[ADVANCED_CONFIG]: advancedPatch.ok ? null : advancedPatch.error,
		});
		if (!(right && advancedPatch.ok)) return;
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
		<form onSubmit={onSubmit} className="flex flex-col gap-4">
			<Guide
				title={t("channels:add.helpHeading")}
				steps={[
					<GuideText text={t("channels:telegram.step1")} href="https://t.me/BotFather" />,
					t("onboarding:channel.step2"),
					t("onboarding:channel.step3"),
				]}
			/>
			<TextField
				{...VERBATIM}
				{...field("telegram_bot_username", setAccountId)}
				label={t("channels:add.botUsernameLabel")}
				value={accountId}
				placeholder={t("channels:add.botUsernamePlaceholder")}
			/>
			<TextField
				{...VERBATIM_SECRET}
				type="password"
				mono
				{...field("telegram_bot_token", setToken)}
				label={t("channels:add.botTokenLabel")}
				value={token}
				placeholder="123456:ABC-DEF..."
			/>
			<DmPolicyField value={dmPolicy} onChange={setDmPolicy} recommended />
			<TextAreaField
				label={t("onboarding:channel.telegramUsernames")}
				hint={t("onboarding:channel.usernameHint")}
				rows={2}
				value={allowlist}
				onInput={setAllowlist}
				placeholder="your_username"
			/>
			<AdvancedConfigPatchField value={advancedConfig} {...field(ADVANCED_CONFIG, setAdvancedConfig)} />
			{error && <ErrorPanel message={error} />}
			<ConnectButton saving={saving}>{t("channels:add.connectBtn")}</ConnectButton>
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
	const { field, accept } = useFieldErrors();

	function onSubmit(e: Event): void {
		e.preventDefault();
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		setError(null);
		const right = accept(e.currentTarget as HTMLFormElement, {
			discord_account_id: accountId.trim() ? null : t("channels:form.accountIdRequired"),
			discord_bot_token: token.trim() ? null : t("channels:slack.botTokenRequired"),
			[ADVANCED_CONFIG]: advancedPatch.ok ? null : advancedPatch.error,
		});
		if (!(right && advancedPatch.ok)) return;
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
		<form onSubmit={onSubmit} className="flex flex-col gap-4">
			<Guide
				title={t("channels:discord.guideTitle")}
				steps={[
					<GuideText text={t("channels:discord.step1")} href="https://discord.com/developers/applications" />,
					<GuideText text={t("channels:discord.step2")} />,
					<GuideText text={t("channels:discord.step3")} />,
					<GuideText text={t("channels:discord.step4")} />,
					<GuideText text={t("channels:discord.step5")} />,
				]}
			/>
			<TextField
				{...VERBATIM}
				{...field("discord_account_id", setAccountId)}
				label={t("channels:form.accountId")}
				value={accountId}
				placeholder={t("channels:discord.accountIdPlaceholder")}
			/>
			<TextField
				{...VERBATIM_SECRET}
				type="password"
				mono
				{...field("discord_bot_token", setToken)}
				label={t("channels:discord.botToken")}
				value={token}
				placeholder={t("channels:discord.botTokenPlaceholder")}
			/>
			{inviteUrl && (
				<Notice tone="neutral" title={t("channels:discord.inviteTitle")}>
					<div>{t("channels:discord.inviteHint")}</div>
					<ExternalLink href={inviteUrl} className="break-all">
						{inviteUrl}
					</ExternalLink>
				</Notice>
			)}
			<DmPolicyField value={dmPolicy} onChange={setDmPolicy} recommended />
			<TextAreaField
				label={t("channels:discord.allowedUsers")}
				hint={t("channels:discord.allowedUsersHint")}
				rows={2}
				value={allowlist}
				onInput={setAllowlist}
				placeholder="your_username"
			/>
			<TextAreaField
				label={t("channels:discord.channelPatterns")}
				hint={t("channels:discord.channelPatternsHint")}
				rows={2}
				value={channelPatterns}
				onInput={setChannelPatterns}
				placeholder="ticket-*"
			/>
			<AdvancedConfigPatchField value={advancedConfig} {...field(ADVANCED_CONFIG, setAdvancedConfig)} />
			{error && <ErrorPanel message={error} />}
			<ConnectButton saving={saving}>{t("channels:add.connectBtn")}</ConnectButton>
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
	const { field, accept } = useFieldErrors();

	function onSubmit(e: Event): void {
		e.preventDefault();
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		setError(null);
		const right = accept(e.currentTarget as HTMLFormElement, {
			nostr_account_id: accountId.trim() ? null : t("channels:form.accountIdRequired"),
			nostr_secret_key: secretKey.trim() ? null : t("channels:nostr.secretKeyRequired"),
			[ADVANCED_CONFIG]: advancedPatch.ok ? null : advancedPatch.error,
		});
		if (!(right && advancedPatch.ok)) return;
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
		<form onSubmit={onSubmit} className="flex flex-col gap-4">
			<Guide
				title={t("channels:nostr.guideTitle")}
				steps={[
					<GuideText text={t("channels:nostr.step1")} />,
					<GuideText text={t("channels:nostr.step2")} />,
					<GuideText text={t("channels:nostr.step3")} />,
					<GuideText text={t("channels:nostr.step4")} />,
				]}
			/>
			<TextField
				{...VERBATIM}
				{...field("nostr_account_id", setAccountId)}
				label={t("channels:form.accountId")}
				value={accountId}
				placeholder={t("channels:nostr.accountIdPlaceholder")}
			/>
			<TextField
				{...VERBATIM_SECRET}
				type="password"
				mono
				{...field("nostr_secret_key", setSecretKey)}
				label={t("channels:nostr.secretKey")}
				value={secretKey}
				placeholder={t("channels:nostr.secretKeyPlaceholder")}
			/>
			<TextField
				mono
				name="nostr_relays"
				label={t("channels:nostr.relays")}
				value={relays}
				onInput={setRelays}
				placeholder="wss://relay.damus.io, wss://nos.lol"
			/>
			<DmPolicyField value={dmPolicy} onChange={setDmPolicy} />
			<TextAreaField
				mono
				name="nostr_allowed_pubkeys"
				label={t("channels:nostr.allowedKeys")}
				value={allowlist}
				onInput={setAllowlist}
				placeholder={"npub1abc123...\nnpub1def456..."}
			/>
			<AdvancedConfigPatchField value={advancedConfig} {...field(ADVANCED_CONFIG, setAdvancedConfig)} />
			{error && <ErrorPanel message={error} />}
			<ConnectButton saving={saving}>{t("channels:nostr.connect")}</ConnectButton>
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
	const { field, accept } = useFieldErrors();

	function splitLines(value: string): string[] {
		return value
			.trim()
			.split(/\n/)
			.map((s) => s.trim())
			.filter(Boolean);
	}

	function onSubmit(e: Event): void {
		e.preventDefault();
		const advancedPatch = parseChannelConfigPatch(advancedConfig);
		setError(null);
		const right = accept(e.currentTarget as HTMLFormElement, {
			signal_account: account.trim() ? null : t("channels:signal.accountRequired"),
			signal_http_url: httpUrl.trim() ? null : t("channels:signal.daemonRequired"),
			[ADVANCED_CONFIG]: advancedPatch.ok ? null : advancedPatch.error,
		});
		if (!(right && advancedPatch.ok)) return;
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
		<form onSubmit={onSubmit} className="flex flex-col gap-4">
			<Notice tone="neutral" title={t("channels:signal.requires")}>
				<GuideText text={t("channels:signal.intro")} href="https://github.com/AsamK/signal-cli" />
				<CodeBlock
					className="mt-2"
					label={t("channels:signal.requires")}
					text="signal-cli daemon --http localhost:8080"
					wrap
				/>
			</Notice>
			<TextField
				{...VERBATIM}
				{...field("signal_account", setAccount)}
				label={t("channels:signal.account")}
				value={account}
				placeholder="+15551234567"
			/>
			<TextField
				type="url"
				mono
				{...field("signal_http_url", setHttpUrl)}
				label={t("channels:signal.daemonUrl")}
				value={httpUrl}
				placeholder="http://127.0.0.1:8080"
			/>
			<DmPolicyField value={dmPolicy} onChange={setDmPolicy} />
			<SelectField
				label={t("channels:signal.groupPolicy")}
				value={groupPolicy}
				onChange={setGroupPolicy}
				options={[
					{ value: "disabled", label: t("channels:form.dmPolicyDisabled") },
					{ value: "allowlist", label: t("channels:form.dmPolicyAllowlist") },
					{ value: "open", label: t("channels:signal.groupOpen") },
				]}
			/>
			<TextAreaField
				name="signal_allowlist"
				label={t("channels:signal.dmAllowlist")}
				rows={2}
				value={allowlist}
				onInput={setAllowlist}
				placeholder={"+15551234567\n550e8400-e29b-41d4-a716-446655440000"}
			/>
			<TextAreaField
				name="signal_group_allowlist"
				label={t("channels:signal.groupAllowlist")}
				rows={2}
				value={groupAllowlist}
				onInput={setGroupAllowlist}
				placeholder={t("channels:signal.groupIdPlaceholder")}
			/>
			<AdvancedConfigPatchField value={advancedConfig} {...field(ADVANCED_CONFIG, setAdvancedConfig)} />
			{error && <ErrorPanel message={error} />}
			<ConnectButton saving={saving}>{t("channels:signal.connect")}</ConnectButton>
		</form>
	);
}
