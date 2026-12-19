// ── Environment section ──────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import {
	Badge,
	EmptyState,
	ListItem,
	Loading,
	SectionHeading,
	StatusMessage,
	SubHeading,
	useSaveState,
} from "../../components/forms";
import { IconButton } from "../../components/ui/IconButton";
import * as gon from "../../gon";
import { localizedApiErrorMessage } from "../../helpers";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import type { VaultStatus } from "../../types/gon";
import { rerender } from "./_shared";

interface EnvVar {
	id: string;
	key: string;
	encrypted?: boolean;
	updated_at?: string;
}

interface EnvVaultNoticeProps {
	vaultStatus: VaultStatus | null;
	authHasPassword: boolean;
}

function EnvVaultNotice({ vaultStatus, authHasPassword }: EnvVaultNoticeProps): VNode | null {
	if (!vaultStatus || vaultStatus === "disabled" || vaultStatus === "disabled_until_restart") return null;

	return (
		<div
			className="text-xs"
			style={{
				maxWidth: "600px",
				padding: "8px 12px",
				borderRadius: "6px",
				border: "1px solid var(--border)",
				background: "var(--bg)",
			}}
		>
			{vaultStatus === "unsealed" ? (
				<>
					<span style={{ color: "var(--accent)" }}>{t("settings:environment.vaultUnlocked")}</span>{" "}
					{t("settings:environment.keysEncrypted")}
				</>
			) : vaultStatus === "sealed" ? (
				<>
					<span style={{ color: "var(--warning)" }}>{t("settings:environment.vaultLocked")}</span>{" "}
					{t("settings:environment.lockedHint")}{" "}
					<a href="/settings/vault" style={{ color: "inherit", textDecoration: "underline" }}>
						{t("settings:environment.unlockInSettings")}
					</a>
				</>
			) : (
				<>
					<span className="text-[var(--muted)]">{t("settings:environment.vaultNotSetUp")}</span>{" "}
					{authHasPassword ? (
						<>
							<a href="/settings/vault" style={{ color: "inherit", textDecoration: "underline" }}>
								{t("settings:environment.initVault")}
							</a>{" "}
							{t("settings:environment.toEncrypt")}
						</>
					) : (
						<>
							<a href="/settings/security" style={{ color: "inherit", textDecoration: "underline" }}>
								{t("settings:environment.setPassword")}
							</a>{" "}
							{t("settings:environment.toEncrypt")}
						</>
					)}
				</>
			)}
		</div>
	);
}

export function EnvironmentSection(): VNode {
	const [envVars, setEnvVars] = useState<EnvVar[]>([]);
	const [envLoading, setEnvLoading] = useState(true);
	const [newKey, setNewKey] = useState("");
	const [newValue, setNewValue] = useState("");
	const save = useSaveState();
	const [updateId, setUpdateId] = useState<string | null>(null);
	const [updateValue, setUpdateValue] = useState("");

	function fetchEnvVars(): void {
		fetch("/api/env")
			.then((r) => (r.ok ? r.json() : { env_vars: [] }))
			.then((d: { env_vars?: EnvVar[] }) => {
				setEnvVars(d.env_vars || []);
				setEnvLoading(false);
				rerender();
			})
			.catch(() => {
				setEnvLoading(false);
				rerender();
			});
	}

	useEffect(() => {
		fetchEnvVars();
	}, []);

	function onAdd(e: Event): void {
		e.preventDefault();
		save.reset();
		const key = newKey.trim();
		if (!key) {
			save.setError(t("settings:environment.keyRequired"));
			rerender();
			return;
		}
		if (!/^[A-Za-z0-9_]+$/.test(key)) {
			save.setError(t("settings:environment.keyInvalid"));
			rerender();
			return;
		}
		save.setSaving(true);
		rerender();
		fetch("/api/env", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ key, value: newValue }),
		})
			.then((r) => {
				if (r.ok) {
					setNewKey("");
					setNewValue("");
					save.flashSaved();
					fetchEnvVars();
				} else {
					return r
						.json()
						.then((d: unknown) =>
							save.setError(
								localizedApiErrorMessage(
									d as Parameters<typeof localizedApiErrorMessage>[0],
									t("common:errors.saveFailed"),
								),
							),
						);
				}
				save.setSaving(false);
				rerender();
			})
			.catch((err: Error) => {
				save.setError(err.message);
				save.setSaving(false);
				rerender();
			});
	}

	function onDelete(id: string): void {
		fetch(`/api/env/${id}`, { method: "DELETE" }).then(() => fetchEnvVars());
	}

	function onStartUpdate(id: string): void {
		setUpdateId(id);
		setUpdateValue("");
		rerender();
	}

	function onCancelUpdate(): void {
		setUpdateId(null);
		setUpdateValue("");
		rerender();
	}

	function onConfirmUpdate(key: string): void {
		fetch("/api/env", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ key, value: updateValue }),
		}).then((r) => {
			if (r.ok) {
				setUpdateId(null);
				setUpdateValue("");
				fetchEnvVars();
			}
		});
	}

	const envVaultStatus = gon.get("vault_status") ?? null;
	const authHasPassword = gon.get("auth_has_password") === true;

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:environment.title")} />
			<p className="text-xs text-[var(--muted)] leading-relaxed" style={{ maxWidth: "600px", margin: 0 }}>
				{t("settings:environment.description")}
			</p>
			<EnvVaultNotice vaultStatus={envVaultStatus} authHasPassword={authHasPassword} />

			{envLoading ? (
				<Loading />
			) : (
				<>
					{/* Existing variables */}
					<div style={{ maxWidth: "600px" }}>
						{envVars.length > 0 ? (
							<div style={{ display: "flex", flexDirection: "column", gap: "6px", marginBottom: "12px" }}>
								{envVars.map((v) =>
									updateId === v.id ? (
										<div className="provider-item" style={{ marginBottom: 0 }} key={v.id}>
											<form
												style={{ display: "flex", alignItems: "center", gap: "6px", flex: 1 }}
												onSubmit={(e: Event) => {
													e.preventDefault();
													onConfirmUpdate(v.key);
												}}
											>
												<code style={{ fontSize: "0.8rem", fontFamily: "var(--font-mono)" }}>{v.key}</code>
												{v.encrypted ? (
													<Badge label={t("settings:environment.encrypted")} variant="configured" />
												) : (
													<Badge label={t("settings:environment.plaintext")} />
												)}
												<input
													type="password"
													className="provider-key-input"
													name="env_update_value"
													autoComplete="new-password"
													autoCorrect="off"
													autoCapitalize="off"
													spellcheck={false}
													value={updateValue}
													onInput={(e: Event) => setUpdateValue(targetValue(e))}
													placeholder={t("common:actions.newValue")}
													style={{ flex: 1 }}
												/>
												<button type="submit" className="provider-btn">
													{t("common:actions.save")}
												</button>
												<button type="button" className="provider-btn" onClick={onCancelUpdate}>
													{t("common:actions.cancel")}
												</button>
											</form>
										</div>
									) : (
										<ListItem
											key={v.id}
											name={<span style={{ fontFamily: "var(--font-mono)", fontSize: ".8rem" }}>{v.key}</span>}
											badges={[
												v.encrypted ? (
													<Badge label={t("settings:environment.encrypted")} variant="configured" />
												) : (
													<Badge label={t("settings:environment.plaintext")} />
												),
											]}
											meta={
												<span style={{ display: "flex", gap: "12px" }}>
													<span>{"\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022"}</span>
													<time dateTime={v.updated_at}>{v.updated_at}</time>
												</span>
											}
											actions={[
												<button
													type="button"
													key="update"
													className="provider-btn provider-btn-sm"
													onClick={() => onStartUpdate(v.id)}
												>
													{t("common:actions.update")}
												</button>,
												<IconButton
													key="delete"
													icon="trash"
													tone="danger"
													label={t("common:actions.delete")}
													onClick={() => onDelete(v.id)}
												/>,
											]}
										/>
									),
								)}
							</div>
						) : (
							<EmptyState message={t("settings:environment.noVariables")} />
						)}
					</div>

					{/* Add variable */}
					<div style={{ maxWidth: "600px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
						<SubHeading title={t("settings:environment.addVariable")} />
						<form onSubmit={onAdd}>
							<div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
								<input
									type="text"
									className="provider-key-input"
									name="env_key"
									autoComplete="off"
									autoCorrect="off"
									autoCapitalize="off"
									spellcheck={false}
									value={newKey}
									onInput={(e: Event) => setNewKey(targetValue(e))}
									placeholder="KEY_NAME"
									style={{ flex: 1, minWidth: "120px", fontFamily: "var(--font-mono)", fontSize: ".8rem" }}
								/>
								<input
									type="password"
									className="provider-key-input"
									name="env_value"
									autoComplete="new-password"
									autoCorrect="off"
									autoCapitalize="off"
									spellcheck={false}
									value={newValue}
									onInput={(e: Event) => setNewValue(targetValue(e))}
									placeholder={t("settings:environment.valuePlaceholder")}
									style={{ flex: 2, minWidth: "200px" }}
								/>
								<button type="submit" className="provider-btn" disabled={save.saving || !newKey.trim()}>
									{save.saving ? t("common:actions.saving") : t("common:actions.add")}
								</button>
							</div>
							<StatusMessage error={save.error} success={save.saved ? t("settings:environment.variableSaved") : null} />
						</form>
					</div>
				</>
			)}
		</div>
	);
}
