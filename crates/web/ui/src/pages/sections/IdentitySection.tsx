// ── User Profile section ─────────────────────────────────────
//
// User-level settings: your name, UI language, version display.
// Agent identity (name, emoji, theme, soul) is now managed on the
// Agents page via inline editing.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { TextField } from "../../components/ui/Input";
import { FormMessage } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { useSaveState } from "../../components/ui/SaveButton";
import { SelectField } from "../../components/ui/Select";
import { Loading } from "../../components/ui/States";
import * as gon from "../../gon";
import { refresh as refreshGon } from "../../gon";
import { setLocale, t } from "../../i18n";
import { updateIdentity } from "../../identity-utils";
import type { IdentityData, RpcResponse } from "./_shared";
import { identity, loading, refusalText, rerender } from "./_shared";

function UserNameSection(): VNode {
	const id = identity.value;
	const [userName, setUserName] = useState(id?.user_name || "");
	const save = useSaveState(t("settings:identity.yourNameTitle"));
	const editingRef = useRef(false);

	useEffect(() => {
		if (!id) return;
		if (editingRef.current) return;
		setUserName(id.user_name || "");
	}, [id]);

	function saveName(): void {
		const trimmed = userName.trim();
		const currentValue = (identity.value?.user_name || "").trim();
		save.reset();
		if (trimmed === currentValue) {
			editingRef.current = false;
			return;
		}
		if (!trimmed) {
			editingRef.current = false;
			save.setError(t("settings:identity.yourNameRequired"));
			return;
		}
		save.setSaving(true);
		updateIdentity({ user_name: trimmed }, { agentId: "main" }).then((res: RpcResponse) => {
			save.setSaving(false);
			editingRef.current = false;
			if (res?.ok) {
				const payload = res.payload as IdentityData;
				identity.value = payload;
				gon.set("identity", payload as import("../../types/gon").ResolvedIdentity);
				refreshGon();
				setUserName(payload?.user_name || "");
				save.flashSaved();
			} else {
				save.setError(refusalText(res, t("common:errors.saveFailed")));
			}
		});
	}

	return (
		<Section
			title={t("settings:identity.yourNameTitle")}
			hint={<RichText text={t("settings:identity.userNameSavedTo")} />}
		>
			<div className="flex flex-wrap items-center gap-2">
				<TextField
					label={t("settings:identity.yourNameTitle")}
					hideLabel
					className="w-72 max-w-full"
					value={userName}
					error={save.error}
					onFocus={() => {
						editingRef.current = true;
					}}
					onInput={setUserName}
					onBlur={saveName}
					placeholder={t("settings:identity.yourNamePlaceholder")}
				/>
				{save.saving ? <Loading label={t("common:actions.saving")} /> : null}
				<FormMessage success={save.saved ? t("common:actions.saved") : null} />
			</div>
		</Section>
	);
}

function LanguageSection(): VNode {
	const [language, setLanguage] = useState(localStorage.getItem("antre-locale") || "auto");
	const save = useSaveState(t("settings:identity.languageSection"));

	function applyLanguage(): void {
		save.reset();
		save.setSaving(true);
		setLocale(language === "auto" ? navigator.language || "en" : language)
			.then(() => {
				if (language === "auto") localStorage.removeItem("antre-locale");
				save.flashSaved();
			})
			.catch((err: Error) => save.setError(err?.message || t("common:errors.languageFailed")))
			.finally(() => {
				save.setSaving(false);
				// The texts outside this section follow the new language too.
				rerender();
			});
	}

	return (
		<Section title={t("settings:identity.languageSection")} hint={t("settings:identity.uiLanguageHint")}>
			<div className="flex flex-wrap items-end gap-2">
				<SelectField
					id="identityLanguageSelect"
					label={t("settings:identity.uiLanguage")}
					className="w-56 max-w-full"
					value={language}
					onChange={(next) => {
						setLanguage(next);
						save.reset();
					}}
					options={[
						{ value: "auto", label: t("settings:identity.languageAuto") },
						// Each language in its own words, so that someone lost in the wrong one finds theirs.
						{ value: "en", label: "English" },
						{ value: "fr", label: "Français" },
						{ value: "zh", label: "简体中文" },
						{ value: "zh-TW", label: "正體中文（臺灣）" },
					]}
				/>
				<Button id="identityLanguageApplyBtn" busy={save.saving} onClick={applyLanguage}>
					{save.saving ? t("onboarding:remote.applying") : t("settings:identity.applyLanguage")}
				</Button>
				<FormMessage error={save.error} success={save.saved ? t("settings:identity.languageUpdated") : null} />
			</div>
		</Section>
	);
}

export function IdentitySection(): VNode {
	const version = gon.get("version");
	return (
		<Page scrolls width="narrow" title={t("settings:nav.items.profile")}>
			{loading.value ? (
				<Loading block />
			) : (
				<>
					<UserNameSection />
					<LanguageSection />
					{version ? <p className="m-0 mt-auto text-xs text-ink-muted">v{version}</p> : null}
				</>
			)}
		</Page>
	);
}
