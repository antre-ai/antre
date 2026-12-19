// ── Environment section ──────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { IconButton } from "../../components/ui/IconButton";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { useSaveState } from "../../components/ui/SaveButton";
import { EmptyState, Loading } from "../../components/ui/States";
import * as gon from "../../gon";
import { localizedApiErrorMessage } from "../../helpers";
import { t } from "../../i18n";
import type { VaultStatus } from "../../types/gon";
import { SettingsSectionPage } from "./SettingsSectionPage";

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

	if (vaultStatus === "unsealed") {
		return (
			<Notice tone="ok" title={t("settings:environment.vaultUnlocked")}>
				{t("settings:environment.keysEncrypted")}
			</Notice>
		);
	}

	if (vaultStatus === "sealed") {
		return (
			<Notice tone="warn" title={t("settings:environment.vaultLocked")}>
				{t("settings:environment.lockedHint")}{" "}
				<ButtonLink variant="link" longLabel="wrap" href="/settings/vault">
					{t("settings:environment.unlockInSettings")}
				</ButtonLink>
			</Notice>
		);
	}

	return (
		<Notice tone="neutral" title={t("settings:environment.vaultNotSetUp")}>
			<RichText
				text={t(authHasPassword ? "settings:environment.initVaultHint" : "settings:environment.setPasswordHint")}
				tags={{
					link: (children, key) => (
						<ButtonLink key={key} variant="link" href={authHasPassword ? "/settings/vault" : "/settings/security"}>
							{children}
						</ButtonLink>
					),
				}}
			/>
		</Notice>
	);
}

export function EnvironmentSection(): VNode {
	const [envVars, setEnvVars] = useState<EnvVar[]>([]);
	const [envLoading, setEnvLoading] = useState(true);
	const [newKey, setNewKey] = useState("");
	const [newValue, setNewValue] = useState("");
	const [keyError, setKeyError] = useState<string | null>(null);
	const save = useSaveState();
	const [updateId, setUpdateId] = useState<string | null>(null);
	const [updateValue, setUpdateValue] = useState("");

	function fetchEnvVars(): void {
		fetch("/api/env")
			.then((r) => (r.ok ? r.json() : { env_vars: [] }))
			.then((d: { env_vars?: EnvVar[] }) => {
				setEnvVars(d.env_vars || []);
				setEnvLoading(false);
			})
			.catch(() => {
				setEnvLoading(false);
			});
	}

	useEffect(() => {
		fetchEnvVars();
	}, []);

	function onAdd(e: Event): void {
		e.preventDefault();
		save.reset();
		setKeyError(null);
		const key = newKey.trim();
		if (!key) {
			setKeyError(t("settings:environment.keyRequired"));
			return;
		}
		if (!/^[A-Za-z0-9_]+$/.test(key)) {
			setKeyError(t("settings:environment.keyInvalid"));
			return;
		}
		save.setSaving(true);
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
			})
			.catch((err: Error) => {
				save.setError(err.message);
				save.setSaving(false);
			});
	}

	function onDelete(id: string): void {
		fetch(`/api/env/${id}`, { method: "DELETE" }).then(() => fetchEnvVars());
	}

	function onStartUpdate(id: string): void {
		setUpdateId(id);
		setUpdateValue("");
	}

	function onCancelUpdate(): void {
		setUpdateId(null);
		setUpdateValue("");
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

	function renderVariable(envVar: EnvVar): VNode {
		const editing = updateId === envVar.id;
		return (
			<ListRow
				key={envVar.id}
				title={<code>{envVar.key}</code>}
				badges={
					envVar.encrypted ? (
						<Badge tone="ok">{t("settings:environment.encrypted")}</Badge>
					) : (
						<Badge>{t("settings:environment.plaintext")}</Badge>
					)
				}
				meta={
					editing ? null : (
						<span className="flex flex-wrap gap-x-3">
							<span>{"\u2022".repeat(8)}</span>
							<time dateTime={envVar.updated_at}>{envVar.updated_at}</time>
						</span>
					)
				}
				actions={
					editing ? null : (
						<>
							<Button size="sm" onClick={() => onStartUpdate(envVar.id)}>
								{t("common:actions.update")}
							</Button>
							<IconButton
								icon="trash"
								tone="danger"
								label={t("common:actions.delete")}
								onClick={() => onDelete(envVar.id)}
							/>
						</>
					)
				}
			>
				{editing ? (
					<form
						className="flex flex-wrap items-end gap-2"
						onSubmit={(e: Event) => {
							e.preventDefault();
							onConfirmUpdate(envVar.key);
						}}
					>
						<TextField
							type="password"
							label={t("common:actions.newValue")}
							className="flex-1 basis-full md:basis-56"
							name="env_update_value"
							autoComplete="new-password"
							autoCorrect="off"
							value={updateValue}
							onInput={setUpdateValue}
						/>
						<Actions>
							<Button onClick={onCancelUpdate}>{t("common:actions.cancel")}</Button>
							<Button type="submit" variant="primary">
								{t("common:actions.save")}
							</Button>
						</Actions>
					</form>
				) : null}
			</ListRow>
		);
	}

	return (
		<SettingsSectionPage title={t("settings:environment.title")} subtitle={t("settings:environment.description")}>
			<EnvVaultNotice vaultStatus={envVaultStatus} authHasPassword={authHasPassword} />

			{envLoading ? (
				<Loading block />
			) : (
				<>
					{envVars.length > 0 ? (
						<List label={t("settings:environment.title")}>{envVars.map(renderVariable)}</List>
					) : (
						<EmptyState compact title={t("settings:environment.noVariables")} />
					)}

					<Section title={t("settings:environment.addVariable")}>
						<form className="flex flex-wrap items-start gap-4" onSubmit={onAdd}>
							<TextField
								label={t("settings:environment.nameLabel")}
								className="flex-1 basis-48"
								mono
								name="env_key"
								autoComplete="off"
								autoCorrect="off"
								autoCapitalize="off"
								spellcheck={false}
								value={newKey}
								onInput={setNewKey}
								error={keyError}
								placeholder={t("settings:environment.namePlaceholder")}
							/>
							<TextField
								type="password"
								label={t("settings:environment.valueLabel")}
								className="flex-1 basis-full md:basis-56"
								name="env_value"
								autoComplete="new-password"
								autoCorrect="off"
								value={newValue}
								onInput={setNewValue}
							/>
							<Button type="submit" variant="primary" className="md:mt-6" busy={save.saving} disabled={!newKey.trim()}>
								{save.saving ? t("common:actions.saving") : t("settings:environment.addVariable")}
							</Button>
						</form>
						<FormMessage error={save.error} success={save.saved ? t("settings:environment.variableSaved") : null} />
					</Section>
				</>
			)}
		</SettingsSectionPage>
	);
}
