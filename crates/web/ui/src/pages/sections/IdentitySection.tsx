// ── User Profile section ─────────────────────────────────────
//
// User-level settings: your name, UI language, version display.
// Agent identity (name, emoji, theme, soul) is now managed on the
// Agents page via inline editing.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { SectionHeading, StatusMessage, SubHeading } from "../../components/forms";
import { RichText } from "../../components/RichText";
import * as gon from "../../gon";
import { refresh as refreshGon } from "../../gon";
import { setLocale, t } from "../../i18n";
import { updateIdentity } from "../../identity-utils";
import { targetValue } from "../../typed-events";
import type { IdentityData, RpcResponse } from "./_shared";
import { identity, loading, rerender } from "./_shared";

export function IdentitySection(): VNode {
	const id = identity.value;
	const storedLocale = localStorage.getItem("antre-locale");

	const [userName, setUserName] = useState(id?.user_name || "");
	const [uiLanguage, setUiLanguage] = useState(storedLocale || "auto");
	const [userNameSaving, setUserNameSaving] = useState(false);
	const [languageSaving, setLanguageSaving] = useState(false);
	const [saved, setSaved] = useState(false);
	const [languageSaved, setLanguageSaved] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [languageError, setLanguageError] = useState<string | null>(null);
	const userNameEditingRef = useRef(false);

	useEffect(() => {
		if (!id) return;
		if (userNameEditingRef.current) return;
		setUserName(id.user_name || "");
	}, [id]);

	const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	function flashSaved(): void {
		if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
		setSaved(true);
		savedTimerRef.current = setTimeout(() => {
			savedTimerRef.current = null;
			setSaved(false);
			rerender();
		}, 2000);
	}

	if (loading.value) {
		return (
			<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
				<div className="text-xs text-[var(--muted)]">{t("common:status.loading")}</div>
			</div>
		);
	}

	function onUserNameBlur(e: Event): void {
		const trimmed = targetValue(e).trim();
		const currentValue = (identity.value?.user_name || "").trim();
		if (trimmed === currentValue) {
			userNameEditingRef.current = false;
			return;
		}
		if (!trimmed) {
			userNameEditingRef.current = false;
			setError(t("settings:identity.yourNameRequired"));
			return;
		}
		setError(null);
		setSaved(false);
		setUserNameSaving(true);
		updateIdentity({ user_name: trimmed }, { agentId: "main" }).then((res: RpcResponse) => {
			setUserNameSaving(false);
			userNameEditingRef.current = false;
			if (res?.ok) {
				const payload = res.payload as IdentityData;
				identity.value = payload;
				gon.set("identity", payload as import("../../types/gon").ResolvedIdentity);
				refreshGon();
				setUserName(payload?.user_name || "");
				flashSaved();
			} else {
				setError(res?.error?.message || t("common:errors.saveFailed"));
			}
			rerender();
		});
	}

	function onApplyLanguage(): void {
		setLanguageSaving(true);
		setLanguageSaved(false);
		setLanguageError(null);

		const nextLanguage = uiLanguage === "auto" ? navigator.language || "en" : uiLanguage;
		setLocale(nextLanguage)
			.then(() => {
				if (uiLanguage === "auto") {
					localStorage.removeItem("antre-locale");
				}
				setLanguageSaving(false);
				setLanguageSaved(true);
				setTimeout(() => {
					setLanguageSaved(false);
					rerender();
				}, 2000);
				rerender();
			})
			.catch((err: Error) => {
				setLanguageSaving(false);
				setLanguageError(err?.message || t("common:errors.languageFailed"));
				rerender();
			});
	}

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:nav.items.profile")} />
			<div style={{ maxWidth: "600px", display: "flex", flexDirection: "column", gap: "16px" }}>
				{/* User name */}
				<div>
					<SubHeading title={t("settings:identity.yourNameTitle")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						<RichText text={t("settings:identity.userNameSavedTo")} />
					</p>
					<div className="flex items-center gap-2">
						<input
							type="text"
							className="provider-key-input"
							style={{ width: "100%", maxWidth: "280px" }}
							value={userName}
							onFocus={() => {
								userNameEditingRef.current = true;
							}}
							onInput={(e: Event) => setUserName(targetValue(e))}
							onBlur={onUserNameBlur}
							placeholder={t("settings:identity.yourNamePlaceholder")}
						/>
						{userNameSaving && <span className="text-xs text-[var(--muted)]">{t("common:actions.saving")}</span>}
						<StatusMessage error={error} success={saved ? t("common:actions.saved") : null} />
					</div>
				</div>

				{/* Language */}
				<div>
					<SubHeading title={t("settings:identity.languageSection")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						{t("settings:identity.uiLanguageHint")}
					</p>
					<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
						<label htmlFor="identityLanguageSelect" className="text-xs text-[var(--muted)]">
							{t("settings:identity.uiLanguage")}
						</label>
						<select
							id="identityLanguageSelect"
							className="provider-key-input"
							style={{ maxWidth: "220px" }}
							value={uiLanguage}
							onChange={(e: Event) => {
								setUiLanguage(targetValue(e));
								setLanguageSaved(false);
								setLanguageError(null);
								rerender();
							}}
						>
							<option value="auto">{t("settings:identity.languageAuto")}</option>
							<option value="en">{t("settings:identity.languageEnglish")}</option>
							<option value="fr">{t("settings:identity.languageFrench")}</option>
							<option value="zh">{"\u7B80\u4F53\u4E2D\u6587"}</option>
							<option value="zh-TW">{"\u6B63\u9AD4\u4E2D\u6587\uFF08\u81FA\u7063\uFF09"}</option>
						</select>
						<button
							type="button"
							id="identityLanguageApplyBtn"
							className="provider-btn provider-btn-secondary"
							disabled={languageSaving}
							onClick={onApplyLanguage}
						>
							{languageSaving ? t("onboarding:remote.applying") : t("settings:identity.applyLanguage")}
						</button>
						<StatusMessage
							error={languageError}
							success={languageSaved ? t("settings:identity.languageUpdated") : null}
						/>
					</div>
				</div>
			</div>
			{gon.get("version") ? (
				<p className="text-xs text-[var(--muted)]" style={{ marginTop: "auto", paddingTop: "16px" }}>
					v{gon.get("version")}
				</p>
			) : null}
		</div>
	);
}
