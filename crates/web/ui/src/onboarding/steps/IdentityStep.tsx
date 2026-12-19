// ── Identity step (name, timezone) ───────────────────────────

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { EmojiField } from "../../components/ui/EmojiField";
import { TextField } from "../../components/ui/Input";
import { get as getGon, refresh as refreshGon } from "../../gon";
import { t } from "../../i18n";
import { agentDisplayName, type IdentityErrors, updateIdentity, validateIdentityFields } from "../../identity-utils";
import { detectBrowserTimezone, ErrorPanel, Step, StepActions } from "../shared";
import type { IdentityInfo } from "../types";

/** The agent's own emoji until the user picks one. */
const DEFAULT_EMOJI = "\u{1f916}";

type IdentityField = "userName" | "name" | "emoji" | "theme";

const USER_NAME_ID = "onboarding-user-name";
const AGENT_NAME_ID = "onboarding-agent-name";

export function IdentityStep({ onNext, onBack }: { onNext: () => void; onBack?: (() => void) | null }): VNode {
	const identityData = (getGon("identity") as IdentityInfo) || {};
	const [userName, setUserName] = useState(identityData.user_name || "");
	const [name, setName] = useState(agentDisplayName(identityData.name));
	const [emoji, setEmoji] = useState(identityData.emoji || DEFAULT_EMOJI);
	const [theme, setTheme] = useState(identityData.theme || "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [fieldErrors, setFieldErrors] = useState<IdentityErrors>({});

	/** What the user has written, even emptied: what the server knows no longer replaces it. */
	const touched = useRef(new Set<IdentityField>());

	useEffect(() => {
		let cancelled = false;
		refreshGon().then(() => {
			if (cancelled) return;
			const refreshed = (getGon("identity") as IdentityInfo) || {};
			const untouched = (field: IdentityField): boolean => !touched.current.has(field);
			if (refreshed.user_name && untouched("userName")) setUserName(refreshed.user_name);
			if (refreshed.name && untouched("name")) setName(agentDisplayName(refreshed.name));
			if (refreshed.emoji && untouched("emoji")) setEmoji(refreshed.emoji);
			if (refreshed.theme && untouched("theme")) setTheme(refreshed.theme);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	function onSubmit(e: Event): void {
		e.preventDefault();
		if (saving) return;
		setError(null);
		const errors = validateIdentityFields(name, userName);
		setFieldErrors(errors);
		const wrong = errors.userName ? USER_NAME_ID : errors.name ? AGENT_NAME_ID : null;
		if (wrong) {
			document.getElementById(wrong)?.focus();
			return;
		}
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
					id={USER_NAME_ID}
					label={t("onboarding:identity.yourName")}
					required
					error={fieldErrors.userName}
					value={userName}
					onInput={(value) => {
						touched.current.add("userName");
						setUserName(value);
						setFieldErrors((prev) => ({ ...prev, userName: undefined }));
					}}
					placeholder={t("onboarding:identity.yourNamePlaceholder")}
				/>
				<div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_120px]">
					<TextField
						id={AGENT_NAME_ID}
						label={t("onboarding:identity.agentName")}
						required
						error={fieldErrors.name}
						value={name}
						onInput={(value) => {
							touched.current.add("name");
							setName(value);
							setFieldErrors((prev) => ({ ...prev, name: undefined }));
						}}
						placeholder={t("onboarding:identity.agentNamePlaceholder")}
					/>
					<EmojiField
						label={t("onboarding:identity.emoji")}
						value={emoji}
						onChange={(value) => {
							touched.current.add("emoji");
							setEmoji(value);
						}}
					/>
				</div>
				<TextField
					label={t("onboarding:identity.personality")}
					hint={t("onboarding:identity.personalityHint")}
					value={theme}
					onInput={(value) => {
						touched.current.add("theme");
						setTheme(value);
					}}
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
