import type { ComponentChildren, VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Button, ButtonLink } from "../../../components/ui/Button";
import { ChoiceCards } from "../../../components/ui/ChoiceCards";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Field } from "../../../components/ui/Field";
import { Notice } from "../../../components/ui/Notice";
import { VAULT_SEALED } from "../../../helpers";
import { t } from "../../../i18n";
import { navigate } from "../../../router";
import { settingsPath } from "../../../routes";
import type { RemoteMode } from "./remote-status";

/** The tools answer with the page that fixes the problem, such as the one that turns Funnel on. */
function linkedText(text: string): ComponentChildren[] {
	return text
		.split(/(https?:\/\/[^\s]+)/g)
		.filter(Boolean)
		.map((part, index) =>
			/^https?:\/\//.test(part) ? (
				<ExternalLink key={index} href={part} className="break-all">
					{part}
				</ExternalLink>
			) : (
				part
			),
		);
}

export function RemoteError({ error }: { error: string | null }): VNode | null {
	if (!error) return null;
	return (
		<Notice
			tone="error"
			actions={
				error === VAULT_SEALED ? (
					<Button size="sm" onClick={() => navigate(settingsPath("vault"))}>
						{t("settings:remote.unlockVault")}
					</Button>
				) : undefined
			}
		>
			<span className="whitespace-pre-line">
				{error === VAULT_SEALED ? t("errors:codes.VAULT_SEALED") : linkedText(error)}
			</span>
		</Notice>
	);
}

interface MissingCliProps {
	cli: string;
	installHref: string;
	installLabel: string;
	checking: boolean;
	onRecheck: () => void;
}

export function MissingCli({ cli, installHref, installLabel, checking, onRecheck }: MissingCliProps): VNode {
	return (
		<Notice
			tone="neutral"
			actions={
				<>
					<Button size="sm" busy={checking} onClick={onRecheck}>
						{t("settings:remote.recheck")}
					</Button>
					<ButtonLink size="sm" variant="primary" href={installHref} external>
						{installLabel}
					</ButtonLink>
				</>
			}
		>
			<RichText text={t("settings:remote.cliMissing", { cli })} />
		</Notice>
	);
}

export function modeLabel(mode: RemoteMode): string {
	if (mode === "serve") return t("settings:remote.modeServe");
	if (mode === "funnel") return t("settings:remote.modeFunnel");
	return t("settings:remote.modeOff");
}

/** The server sends an English sentence; the page names the new address in its own language. */
export function PasskeyWarning({ text, host }: { text: string; host: string | undefined }): VNode {
	if (!host) return <Notice tone="warn">{text}</Notice>;
	return (
		<Notice tone="warn" title={t("settings:security.passkeyHostUpdateNeeded")}>
			{t("settings:security.passkeyHostUpdateWarning", { hosts: host })}
		</Notice>
	);
}

interface ModeFieldProps {
	/** What each mode gives access to. */
	modes: ReadonlyArray<{ mode: RemoteMode; meta: string }>;
	value: RemoteMode;
	/** The mode being turned on. */
	configuring: RemoteMode | null;
	hint?: string;
	onChange: (mode: RemoteMode) => void;
}

export function ModeField({ modes, value, configuring, hint, onChange }: ModeFieldProps): VNode {
	return (
		<Field label={t("settings:remote.mode")} hint={hint}>
			<ChoiceCards
				layout="list"
				activation="manual"
				value={value}
				onChange={(mode) => {
					if (mode !== value) onChange(mode);
				}}
				options={modes.map(({ mode, meta }) => ({
					value: mode,
					title: modeLabel(mode),
					meta,
					busy: configuring === mode,
				}))}
			/>
		</Field>
	);
}
