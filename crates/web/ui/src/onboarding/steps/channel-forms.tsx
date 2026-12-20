// ── Channel form sub-components for onboarding ───────────────
//
// Shared helpers and simple channel forms (Telegram, Discord, Nostr).
// Complex forms (Matrix, WhatsApp, Slack, Teams) live in ChannelStep.tsx.

import { type Signal, useSignal } from "@preact/signals";
import type { ComponentChildren, VNode } from "preact";
import { channelStorageNote, deriveSignalAccountId, discordInviteUrl } from "../../channel-utils";
import { BrandIcon } from "../../components/ui/BrandIcon";
import { Button } from "../../components/ui/Button";
import { ActionCards } from "../../components/ui/ChoiceCards";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { Disclosure } from "../../components/ui/Disclosure";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { Notice } from "../../components/ui/Notice";
import { TextAreaField, type TextAreaFieldProps } from "../../components/ui/Textarea";
import { t } from "../../i18n";
import type { ChannelConfig } from "../../pages/ChannelsPage";
import { GuideSteps, type GuideStepsProps, GuideText } from "../../pages/channels/ChannelDialog";
import {
	AdvancedConfigPatchField,
	ChoiceField,
	DmPolicyField,
	DraftField,
	FormErrorsContext,
	SecretField,
} from "../../pages/channels/ChannelFields";
import { type ChannelForm, entriesOf, required, useChannelForm } from "../../pages/channels/channel-form";
import { ChannelType } from "../../types";
import { ErrorPanel } from "../shared";

// ── Types ───────────────────────────────────────────────────

export interface ChannelFormProps {
	onConnected: (name: string, type: string) => void;
}

// ── Shared components ───────────────────────────────────────

/** For an id or a token: the browser must not complete, capitalize or correct it. */
export const VERBATIM = {
	autoComplete: "off",
	autoCapitalize: "none",
	autoCorrect: "off",
	spellcheck: false,
} as const;

/** Where the channels are kept, for those who edit `antre.toml` by hand. */
export function ChannelStorageDetails(): VNode {
	return (
		<Disclosure label={t("channels:page.storageTitle")} className="text-small text-ink-muted">
			<p className="wrap-anywhere">{channelStorageNote()}</p>
		</Disclosure>
	);
}

interface GuideProps {
	title: string;
	steps: GuideStepsProps["steps"];
	/** After the steps. */
	children?: ComponentChildren;
	"data-testid"?: string;
}

/** How to get what the form asks for. */
export function Guide({ title, steps, children, ...rest }: GuideProps): VNode {
	return (
		<Notice {...rest} tone="neutral" title={title}>
			<GuideSteps steps={steps} />
			{children}
		</Notice>
	);
}

interface ListAreaProps extends Omit<TextAreaFieldProps, "value" | "onInput"> {
	draft: Signal<string>;
}

/** A list, with one entry per line. */
export function ListArea({ draft, ...field }: ListAreaProps): VNode {
	return (
		<TextAreaField
			rows={2}
			{...field}
			value={draft.value}
			onInput={(value) => {
				draft.value = value;
			}}
		/>
	);
}

interface ChannelFormFrameProps {
	form: ChannelForm;
	/** Of the button that sends the form. */
	label: string;
	/** Of the button while it runs; "Connecting…" by default. */
	savingLabel?: string;
	onSubmit: () => void;
	children: ComponentChildren;
}

/** What each form has in common: the advanced settings, why the server refused, and the button. */
export function ChannelFormFrame({ form, label, savingLabel, onSubmit, children }: ChannelFormFrameProps): VNode {
	const saving = form.saving.value;
	return (
		<form
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				onSubmit();
			}}
			className="flex flex-col gap-4"
		>
			<FormErrorsContext.Provider value={form.errors}>
				{children}
				<AdvancedConfigPatchField patch={form.advanced} />
			</FormErrorsContext.Provider>
			{form.errors.refusal && <ErrorPanel message={form.errors.refusal} />}
			<Button type="submit" variant="primary" size="lg" block busy={saving}>
				{saving ? (savingLabel ?? t("common:status.connecting")) : label}
			</Button>
		</form>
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
					icon: <BrandIcon name={type} size="lg" />,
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
							<GuideText
								text={t("channels:form.discordInvite")}
								links={{ link: "https://discord.com/developers/applications" }}
							/>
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

export function TelegramForm({ onConnected }: ChannelFormProps): VNode {
	const accountId = useSignal("");
	const token = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const allowlist = useSignal("");
	const form = useChannelForm(ChannelType.Telegram);

	function onSubmit(): void {
		const id = accountId.value.trim();
		const wrong = {
			telegram_bot_username: required(id, t("channels:validation.usernameRequired")),
			telegram_bot_token: required(token.value, t("channels:slack.botTokenRequired")),
		};
		if (!form.check(wrong)) return;
		void form
			.connect(id, {
				token: token.value.trim(),
				dm_policy: dmPolicy.value,
				mention_mode: "mention",
				allowlist: entriesOf(allowlist.value),
			})
			.then((connected) => {
				if (connected) onConnected(id, ChannelType.Telegram);
			});
	}

	return (
		<ChannelFormFrame form={form} onSubmit={onSubmit} label={t("channels:add.connectBtn")}>
			<Guide
				title={t("channels:add.helpHeading")}
				steps={[
					{ text: t("channels:telegram.step1"), links: { link: "https://t.me/BotFather" } },
					t("channels:add.helpStep2"),
					t("onboarding:channel.step3"),
				]}
			/>
			<DraftField
				{...VERBATIM}
				name="telegram_bot_username"
				required
				label={t("channels:add.botUsernameLabel")}
				draft={accountId}
				placeholder={t("channels:add.botUsernamePlaceholder")}
			/>
			<SecretField
				name="telegram_bot_token"
				required
				label={t("channels:add.botTokenLabel")}
				draft={token}
				placeholder="123456:ABC-DEF..."
			/>
			<DmPolicyField policy={dmPolicy} recommended />
			<ListArea
				label={t("onboarding:channel.telegramUsernames")}
				hint={t("onboarding:channel.usernameHint")}
				rows={2}
				draft={allowlist}
				placeholder={t("channels:form.example", { value: "alice" })}
			/>
		</ChannelFormFrame>
	);
}

// ── Discord form ────────────────────────────────────────────

export function DiscordForm({ onConnected }: ChannelFormProps): VNode {
	const accountId = useSignal("");
	const token = useSignal("");
	const dmPolicy = useSignal("allowlist");
	const allowlist = useSignal("");
	const channelPatterns = useSignal("");
	const form = useChannelForm(ChannelType.Discord);

	function onSubmit(): void {
		const id = accountId.value.trim();
		const wrong = {
			discord_account_id: required(id, t("channels:form.accountIdRequired")),
			discord_bot_token: required(token.value, t("channels:slack.botTokenRequired")),
		};
		if (!form.check(wrong)) return;
		const config: ChannelConfig = {
			token: token.value.trim(),
			dm_policy: dmPolicy.value,
			mention_mode: "mention",
			allowlist: entriesOf(allowlist.value),
		};
		const patterns = entriesOf(channelPatterns.value);
		if (patterns.length > 0) config.channel_name_patterns = patterns;
		void form.connect(id, config).then((connected) => {
			if (connected) onConnected(id, ChannelType.Discord);
		});
	}

	const inviteUrl = discordInviteUrl(token.value);

	return (
		<ChannelFormFrame form={form} onSubmit={onSubmit} label={t("channels:add.connectBtn")}>
			<Guide
				title={t("channels:discord.guideTitle")}
				steps={[
					{ text: t("channels:discord.step1"), links: { link: "https://discord.com/developers/applications" } },
					t("channels:discord.step2"),
					t("channels:discord.step3"),
					t("channels:discord.step4"),
					t("channels:discord.step5"),
				]}
			/>
			<DraftField
				{...VERBATIM}
				name="discord_account_id"
				required
				label={t("channels:form.accountId")}
				draft={accountId}
				placeholder={t("channels:discord.accountIdPlaceholder")}
			/>
			<SecretField
				name="discord_bot_token"
				required
				label={t("channels:discord.botToken")}
				draft={token}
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
			<DmPolicyField policy={dmPolicy} recommended />
			<ListArea
				label={t("channels:discord.allowedUsers")}
				hint={t("channels:discord.allowedUsersHint")}
				rows={2}
				draft={allowlist}
				placeholder={t("channels:form.example", { value: "alice" })}
			/>
			<ListArea
				label={t("channels:discord.channelPatterns")}
				hint={t("channels:discord.channelPatternsHint")}
				rows={2}
				draft={channelPatterns}
				placeholder="ticket-*"
			/>
		</ChannelFormFrame>
	);
}

// ── Nostr form ──────────────────────────────────────────────

export function NostrForm({ onConnected }: ChannelFormProps): VNode {
	const accountId = useSignal("");
	const secretKey = useSignal("");
	const relays = useSignal("wss://relay.damus.io, wss://relay.nostr.band, wss://nos.lol");
	const dmPolicy = useSignal("allowlist");
	const allowlist = useSignal("");
	const form = useChannelForm(ChannelType.Nostr);

	function onSubmit(): void {
		const id = accountId.value.trim();
		const wrong = {
			nostr_account_id: required(id, t("channels:form.accountIdRequired")),
			nostr_secret_key: required(secretKey.value, t("channels:nostr.secretKeyRequired")),
		};
		if (!form.check(wrong)) return;
		void form
			.connect(id, {
				secret_key: secretKey.value.trim(),
				relays: entriesOf(relays.value, ","),
				dm_policy: dmPolicy.value,
				allowed_pubkeys: entriesOf(allowlist.value),
			})
			.then((connected) => {
				if (connected) onConnected(id, ChannelType.Nostr);
			});
	}

	return (
		<ChannelFormFrame form={form} onSubmit={onSubmit} label={t("channels:nostr.connect")}>
			<Guide
				title={t("channels:nostr.guideTitle")}
				steps={[
					t("channels:nostr.step1"),
					t("channels:nostr.step2"),
					t("channels:nostr.step3"),
					t("channels:nostr.step4"),
				]}
			/>
			<DraftField
				{...VERBATIM}
				name="nostr_account_id"
				required
				label={t("channels:form.accountId")}
				draft={accountId}
				placeholder={t("channels:nostr.accountIdPlaceholder")}
			/>
			<SecretField
				name="nostr_secret_key"
				required
				label={t("channels:nostr.secretKey")}
				draft={secretKey}
				placeholder={t("channels:nostr.secretKeyPlaceholder")}
			/>
			<DraftField
				mono
				name="nostr_relays"
				label={t("channels:nostr.relays")}
				draft={relays}
				placeholder="wss://relay.damus.io, wss://nos.lol"
			/>
			<DmPolicyField policy={dmPolicy} />
			<ListArea
				mono
				name="nostr_allowed_pubkeys"
				label={t("channels:nostr.allowedKeys")}
				draft={allowlist}
				placeholder={"npub1abc123...\nnpub1def456..."}
			/>
		</ChannelFormFrame>
	);
}

// ── Signal form ──────────────────────────────────────────────

export function SignalForm({ onConnected }: ChannelFormProps): VNode {
	const account = useSignal("");
	const httpUrl = useSignal("http://127.0.0.1:8080");
	const dmPolicy = useSignal("allowlist");
	const groupPolicy = useSignal("disabled");
	const allowlist = useSignal("");
	const groupAllowlist = useSignal("");
	const form = useChannelForm(ChannelType.Signal);

	function onSubmit(): void {
		const wrong = {
			signal_account: required(account.value, t("channels:signal.accountRequired")),
			signal_http_url: required(httpUrl.value, t("channels:signal.daemonRequired")),
		};
		if (!form.check(wrong)) return;
		const id = deriveSignalAccountId(account.value);
		void form
			.connect(id, {
				http_url: httpUrl.value.trim(),
				dm_policy: dmPolicy.value,
				allowlist: entriesOf(allowlist.value),
				group_policy: groupPolicy.value,
				group_allowlist: entriesOf(groupAllowlist.value),
				mention_mode: "mention",
				account: account.value.trim(),
			})
			.then((connected) => {
				if (connected) onConnected(id, ChannelType.Signal);
			});
	}

	return (
		<ChannelFormFrame form={form} onSubmit={onSubmit} label={t("channels:signal.connect")}>
			<Notice tone="neutral" title={t("channels:signal.requires")}>
				<GuideText text={t("channels:signal.intro")} links={{ link: "https://github.com/AsamK/signal-cli" }} />
				<CodeBlock
					className="mt-2"
					label={t("channels:signal.requires")}
					text="signal-cli daemon --http localhost:8080"
					wrap
				/>
			</Notice>
			<DraftField
				{...VERBATIM}
				name="signal_account"
				required
				label={t("channels:signal.account")}
				draft={account}
				placeholder="+15551234567"
			/>
			<DraftField
				type="url"
				mono
				name="signal_http_url"
				required
				label={t("channels:signal.daemonUrl")}
				draft={httpUrl}
				placeholder="http://127.0.0.1:8080"
			/>
			<DmPolicyField policy={dmPolicy} />
			<ChoiceField
				label={t("channels:signal.groupPolicy")}
				choice={groupPolicy}
				options={[
					{ value: "disabled", label: t("channels:form.dmPolicyDisabled") },
					{ value: "allowlist", label: t("channels:signal.groupAllowlistOnly") },
					{ value: "open", label: t("channels:signal.groupOpen") },
				]}
			/>
			<ListArea
				name="signal_allowlist"
				label={t("channels:form.dmAllowlistLabel")}
				rows={2}
				draft={allowlist}
				placeholder={"+15551234567\n550e8400-e29b-41d4-a716-446655440000"}
			/>
			<ListArea
				name="signal_group_allowlist"
				label={t("channels:signal.groupAllowlist")}
				rows={2}
				draft={groupAllowlist}
				placeholder={t("channels:signal.groupIdPlaceholder")}
			/>
		</ChannelFormFrame>
	);
}
