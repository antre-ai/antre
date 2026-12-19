// ── Identity step (name, timezone) ───────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { EmojiField } from "../../components/ui/EmojiField";
import { TextField } from "../../components/ui/Input";
import { get as getGon, refresh as refreshGon } from "../../gon";
import { t } from "../../i18n";
import { updateIdentity, validateIdentityFields } from "../../identity-utils";
import { detectBrowserTimezone, ErrorPanel, Step, StepActions } from "../shared";
import type { IdentityInfo } from "../types";

/** The agent's own emoji until the user picks one. */
const DEFAULT_EMOJI = "\u{1f916}";

export function IdentityStep({ onNext, onBack }: { onNext: () => void; onBack?: (() => void) | null }): VNode {
	const identityData = (getGon("identity") as IdentityInfo) || {};
	const [userName, setUserName] = useState(identityData.user_name || "");
	const [name, setName] = useState(identityData.name || "Antre");
	const [emoji, setEmoji] = useState(identityData.emoji || DEFAULT_EMOJI);
	const [theme, setTheme] = useState(identityData.theme || "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		refreshGon().then(() => {
			if (cancelled) return;
			const refreshed = (getGon("identity") as IdentityInfo) || {};
			if (refreshed.user_name) setUserName((prev: string) => prev || refreshed.user_name || "");
			if (refreshed.name) setName((prev: string) => (prev && prev !== "Antre" ? prev : refreshed.name || ""));
			if (refreshed.emoji) setEmoji((prev: string) => (prev && prev !== DEFAULT_EMOJI ? prev : refreshed.emoji || ""));
			if (refreshed.theme) setTheme((prev: string) => prev || refreshed.theme || "");
		});
		return () => {
			cancelled = true;
		};
	}, []);

	function onSubmit(e: Event): void {
		e.preventDefault();
		if (saving) return;
		const v = validateIdentityFields(name, userName);
		if (!v.valid) {
			setError(v.error);
			return;
		}
		setError(null);
		setSaving(true);
		const userTimezone = detectBrowserTimezone();
		updateIdentity({
			name: name.trim(),
			emoji: emoji.trim() || "",
			theme: theme.trim() || "",
			user_name: userName.trim(),
			user_timezone: userTimezone || "",
		}).then((res: { ok?: boolean; error?: { message?: string } } | null) => {
			setSaving(false);
			if (res?.ok) {
				refreshGon();
				onNext();
			} else {
				setError(res?.error?.message || t("common:errors.saveFailed"));
			}
		});
	}

	return (
		<Step title={t("onboarding:identity.title")} description={t("onboarding:identity.description")}>
			<form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
				<TextField
					label={t("onboarding:identity.yourName")}
					required
					value={userName}
					onInput={setUserName}
					placeholder={t("onboarding:identity.yourNamePlaceholder")}
					autofocus
				/>
				<div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_120px]">
					<TextField
						label={t("onboarding:identity.agentName")}
						required
						value={name}
						onInput={setName}
						placeholder={t("onboarding:identity.agentNamePlaceholder")}
					/>
					<EmojiField label={t("onboarding:identity.emoji")} value={emoji} onChange={setEmoji} />
				</div>
				<TextField
					label={t("onboarding:identity.theme")}
					value={theme}
					onInput={setTheme}
					placeholder={t("onboarding:identity.themePlaceholder")}
				/>
				{error && <ErrorPanel message={error} />}
				<StepActions onBack={onBack}>
					<Button type="submit" variant="primary" size="lg" busy={saving}>
						{saving ? t("common:actions.saving") : t("common:actions.continue")}
					</Button>
				</StepActions>
			</form>
		</Step>
	);
}
