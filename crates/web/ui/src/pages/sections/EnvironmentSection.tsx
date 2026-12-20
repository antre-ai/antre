// ── Environment section ──────────────────────────────────────

import { Fragment, type VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { RetryNotice, RowFailure } from "../../components/ui/Failures";
import { useFormErrors } from "../../components/ui/form-errors";
import { IconButton } from "../../components/ui/IconButton";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { useSaveState } from "../../components/ui/SaveButton";
import { EmptyState, Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import * as gon from "../../gon";
import { t } from "../../i18n";
import { fetchOrThrow, reasonOf, withReason } from "../../refusal";
import type { VaultStatus } from "../../types/gon";
import { showToast } from "../../ui";

interface EnvVar {
	id: string;
	key: string;
	encrypted?: boolean;
	updated_at?: string;
}

/** What went wrong; null when the server accepted. */
async function sendEnv(address: string, init: RequestInit, failed: string): Promise<string | null> {
	try {
		await fetchOrThrow(address, init);
		return null;
	} catch (cause) {
		return withReason(failed, cause);
	}
}

function saveVariable(key: string, value: string): Promise<string | null> {
	return sendEnv(
		"/api/env",
		{ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, value }) },
		t("errors:codes.ENV_SET_FAILED"),
	);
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

/** A long name goes to the next line after an underscore, not in the middle of a word. */
function VariableName({ name }: { name: string }): VNode {
	return (
		<code>
			{name.split(/(?<=_)(?=[^_])/).map((part, index) => (
				<Fragment key={`${index}-${part}`}>
					{index ? <wbr /> : null}
					{part}
				</Fragment>
			))}
		</code>
	);
}

interface VariableRowProps {
	envVar: EnvVar;
	onChanged: () => Promise<void>;
}

function VariableRow({ envVar, onChanged }: VariableRowProps): VNode {
	const [editing, setEditing] = useState(false);
	const [value, setValue] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	/** The refusal of a deletion is not about the new value, nor the other way round. */
	function edit(open: boolean): void {
		setEditing(open);
		setValue("");
		setError(null);
	}

	async function onSave(event: Event): Promise<void> {
		event.preventDefault();
		if (busy) return;
		setBusy(true);
		const refused = await saveVariable(envVar.key, value);
		setBusy(false);
		setError(refused);
		if (refused) return;
		edit(false);
		showToast(t("settings:environment.variableUpdated", { name: envVar.key }), "success");
		await onChanged();
	}

	async function onDelete(): Promise<void> {
		const answer = await confirmAction({
			title: t("settings:environment.deleteTitle", { name: envVar.key }),
			text: t("settings:environment.deleteText"),
			confirmLabel: t("settings:environment.deleteVariable"),
			tone: "danger",
		});
		if (!answer) return;
		setBusy(true);
		const refused = await sendEnv(`/api/env/${envVar.id}`, { method: "DELETE" }, t("errors:codes.ENV_DELETE_FAILED"));
		setBusy(false);
		setError(refused);
		if (refused) return;
		showToast(t("settings:environment.variableDeleted", { name: envVar.key }), "success");
		await onChanged();
	}

	return (
		<ListRow
			title={<VariableName name={envVar.key} />}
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
						<span aria-hidden="true">{"\u2022".repeat(8)}</span>
						<time dateTime={envVar.updated_at}>{envVar.updated_at}</time>
					</span>
				)
			}
			error={error && !editing ? <RowFailure>{error}</RowFailure> : null}
			nameActions
			actions={
				editing ? null : (
					<>
						<Button size="sm" onClick={() => edit(true)}>
							{t("common:actions.update")}
						</Button>
						<IconButton icon="trash" tone="danger" label={t("common:actions.delete")} busy={busy} onClick={onDelete} />
					</>
				)
			}
		>
			{editing ? (
				<form data-opened className="flex flex-wrap items-start gap-2" onSubmit={onSave}>
					<TextField
						type="password"
						label={t("common:actions.newValue")}
						className="flex-1 basis-full md:basis-56"
						name="env_update_value"
						focusOnMount
						autoComplete="new-password"
						autoCorrect="off"
						value={value}
						onInput={setValue}
						error={error}
					/>
					<Actions className="md:mt-6">
						<Button onClick={() => edit(false)}>{t("common:actions.cancel")}</Button>
						<Button type="submit" variant="primary" busy={busy}>
							{busy ? t("common:actions.saving") : t("common:actions.save")}
						</Button>
					</Actions>
				</form>
			) : null}
		</ListRow>
	);
}

export function EnvironmentSection(): VNode {
	const [envVars, setEnvVars] = useState<EnvVar[]>([]);
	const [envLoading, setEnvLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [newKey, setNewKey] = useState("");
	const [newValue, setNewValue] = useState("");
	const errors = useFormErrors();
	const save = useSaveState();

	async function fetchEnvVars(): Promise<void> {
		try {
			const response = await fetchOrThrow("/api/env");
			const { env_vars: read = [] }: { env_vars?: EnvVar[] } = await response.json();
			setEnvVars(read);
			setLoadError(null);
		} catch (cause) {
			setLoadError(reasonOf(cause));
		}
		setEnvLoading(false);
	}

	useEffect(() => {
		fetchEnvVars();
	}, []);

	async function onAdd(event: Event): Promise<void> {
		event.preventDefault();
		save.reset();
		const key = newKey.trim();
		const wrong = key
			? /^[A-Za-z0-9_]+$/.test(key)
				? null
				: t("settings:environment.keyInvalid")
			: t("settings:environment.keyRequired");
		if (!errors.accept({ key: wrong })) return;
		save.setSaving(true);
		const refused = await saveVariable(key, newValue);
		save.setSaving(false);
		save.setError(refused);
		if (refused) return;
		setNewKey("");
		setNewValue("");
		save.flashSaved();
		await fetchEnvVars();
	}

	const envVaultStatus = gon.get("vault_status") ?? null;
	const authHasPassword = gon.get("auth_has_password") === true;

	function renderList(): VNode | null {
		if (envVars.length > 0) {
			return (
				<List label={t("settings:environment.title")}>
					{envVars.map((envVar) => (
						<VariableRow key={envVar.id} envVar={envVar} onChanged={fetchEnvVars} />
					))}
				</List>
			);
		}
		if (loadError) return null;
		return <EmptyState compact title={t("settings:environment.noVariables")} />;
	}

	return (
		<Page
			scrolls
			width="narrow"
			title={t("settings:environment.title")}
			subtitle={t("settings:environment.description")}
		>
			<EnvVaultNotice vaultStatus={envVaultStatus} authHasPassword={authHasPassword} />

			{envLoading ? (
				<Loading block />
			) : (
				<>
					{loadError ? (
						<RetryNotice title={t("errors:codes.ENV_LIST_FAILED")} onRetry={fetchEnvVars}>
							{loadError}
						</RetryNotice>
					) : null}
					{renderList()}

					<Section title={t("settings:environment.addVariable")}>
						<form noValidate className="flex flex-col gap-4" onSubmit={onAdd}>
							<div className="grid items-start gap-4 sm:grid-cols-2">
								<TextField
									label={t("settings:environment.nameLabel")}
									mono
									required
									name="env_key"
									autoComplete="off"
									autoCorrect="off"
									autoCapitalize="off"
									spellcheck={false}
									value={newKey}
									onInput={setNewKey}
									{...errors.field("key")}
									placeholder={t("settings:environment.namePlaceholder")}
								/>
								<TextField
									type="password"
									label={t("settings:environment.valueLabel")}
									name="env_value"
									autoComplete="new-password"
									autoCorrect="off"
									value={newValue}
									onInput={setNewValue}
								/>
							</div>
							<Actions>
								<Button type="submit" variant="primary" busy={save.saving}>
									{save.saving ? t("common:actions.saving") : t("settings:environment.addVariable")}
								</Button>
								<FormMessage error={save.error} success={save.saved ? t("settings:environment.variableSaved") : null} />
							</Actions>
						</form>
					</Section>
				</>
			)}
		</Page>
	);
}
