import type { ComponentChildren, VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Button, ButtonLink } from "../../../components/ui/Button";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Field } from "../../../components/ui/Field";
import { Notice } from "../../../components/ui/Notice";
import { Segmented } from "../../../components/ui/Segmented";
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
				error === "vault is sealed" ? (
					<Button size="sm" onClick={() => navigate(settingsPath("vault"))}>
						{t("settings:remote.unlockVault")}
					</Button>
				) : undefined
			}
		>
			<span className="whitespace-pre-line">{linkedText(error)}</span>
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

interface ModeFieldProps {
	modes: RemoteMode[];
	value: RemoteMode;
	busy: boolean;
	hint?: string;
	onChange: (mode: RemoteMode) => void;
}

export function ModeField({ modes, value, busy, hint, onChange }: ModeFieldProps): VNode {
	return (
		<Field label={t("settings:remote.mode")} hint={hint}>
			<Segmented
				activation="manual"
				value={value}
				busy={busy}
				onChange={onChange}
				options={modes.map((mode) => ({ value: mode, label: modeLabel(mode) }))}
			/>
		</Field>
	);
}
