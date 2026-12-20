// ── Security section ─────────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Actions, Card } from "../../components/ui/Card";
import { RetryNotice, RowFailure } from "../../components/ui/Failures";
import { useFormErrors } from "../../components/ui/form-errors";
import { InlineEdit } from "../../components/ui/InlineEdit";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { SecretShownOnce } from "../../components/ui/SecretShownOnce";
import { EmptyState, Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { formatList } from "../../format";
import { refresh as refreshGon } from "../../gon";
import { t as translate, useTranslation } from "../../i18n";
import { fetchAnswer, fetchOrThrow, reasonOf, responseReason, withReason } from "../../refusal";
import { createPasskey, isIpAddress, relyingPartyOf } from "../../webauthn-helpers";
import { rerender } from "./_shared";
import { ApiKeys } from "./security/ApiKeys";
import { ExecAllowlist } from "./security/ExecAllowlist";
import { UtcTime } from "./UtcTime";

interface PasskeyEntry {
	id: number;
	name: string;
	created_at: string;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the password, the passkeys and the sign-in state depend on each other.
export function SecuritySection(): VNode {
	const { t } = useTranslation("settings");
	const [authDisabled, setAuthDisabled] = useState(false);
	const [localhostOnly, setLocalhostOnly] = useState(false);
	const [hasPassword, setHasPassword] = useState(true);
	const [hasPasskeys, setHasPasskeys] = useState(false);
	const [setupComplete, setSetupComplete] = useState(false);
	const [authLoading, setAuthLoading] = useState(true);

	const [curPw, setCurPw] = useState("");
	const [newPw, setNewPw] = useState("");
	const [confirmPw, setConfirmPw] = useState("");
	const [pwMsg, setPwMsg] = useState<string | null>(null);
	const pwErrors = useFormErrors();
	const [pwSaving, setPwSaving] = useState(false);
	const [pwAwaitingReauth, setPwAwaitingReauth] = useState(false);
	const [pwRecoveryKey, setPwRecoveryKey] = useState<string | null>(null);

	const [passkeys, setPasskeys] = useState<PasskeyEntry[]>([]);
	const [pkName, setPkName] = useState("");
	const [pkMsg, setPkMsg] = useState<string | null>(null);
	const [pkErr, setPkErr] = useState<string | null>(null);
	const [pkLoading, setPkLoading] = useState(true);
	const [editingPk, setEditingPk] = useState<number | null>(null);
	const [pkRefused, setPkRefused] = useState<{ id: number; reason: string } | null>(null);
	const [pkLoadError, setPkLoadError] = useState<string | null>(null);
	/** Counts the readings of the list: only the last one asked is right about the last change. */
	const pkReadings = useRef(0);
	const [passkeyOrigins, setPasskeyOrigins] = useState<string[]>([]);
	const [passkeyHostUpdateHosts, setPasskeyHostUpdateHosts] = useState<string[]>([]);

	function notifyAuthStatusChanged(): void {
		window.dispatchEvent(new CustomEvent("antre:auth-status-changed"));
	}

	function deferNextPasswordChangedRedirect(): void {
		window.__antreSuppressNextPasswordChangedRedirect = true;
	}

	function clearPasswordChangedRedirectDeferral(): void {
		window.__antreSuppressNextPasswordChangedRedirect = false;
	}

	function refreshPasskeyHostStatus(): Promise<void> {
		return fetch("/api/auth/status")
			.then((r) => (r.ok ? r.json() : null))
			.then((status: { passkey_host_update_hosts?: string[]; passkey_origins?: string[] } | null) => {
				if (Array.isArray(status?.passkey_host_update_hosts))
					setPasskeyHostUpdateHosts(status?.passkey_host_update_hosts);
				if (Array.isArray(status?.passkey_origins)) setPasskeyOrigins(status?.passkey_origins);
			});
	}

	function reloadIfAuthNowRequiresLogin({ reload = true } = {}): Promise<boolean> {
		return fetch("/api/auth/status")
			.then((r) => (r.ok ? r.json() : null))
			.then((d: { auth_disabled?: boolean; setup_required?: boolean; authenticated?: boolean } | null) => {
				const mustLogin = !!(d && d.auth_disabled === false && d.setup_required === false && d.authenticated === false);
				if (mustLogin && reload) {
					window.location.reload();
					return true;
				}
				return mustLogin;
			})
			.catch(() => false);
	}

	useEffect(() => {
		fetch("/api/auth/status")
			.then((r) => (r.ok ? r.json() : null))
			.then(
				(
					d: {
						auth_disabled?: boolean;
						localhost_only?: boolean;
						has_password?: boolean;
						has_passkeys?: boolean;
						setup_complete?: boolean;
						passkey_origins?: string[];
						passkey_host_update_hosts?: string[];
					} | null,
				) => {
					if (typeof d?.auth_disabled === "boolean") setAuthDisabled(d.auth_disabled);
					if (typeof d?.localhost_only === "boolean") setLocalhostOnly(d.localhost_only);
					if (typeof d?.has_password === "boolean") setHasPassword(d.has_password);
					if (typeof d?.has_passkeys === "boolean") setHasPasskeys(d.has_passkeys);
					if (typeof d?.setup_complete === "boolean") setSetupComplete(d.setup_complete);
					if (Array.isArray(d?.passkey_origins)) setPasskeyOrigins(d?.passkey_origins);
					if (Array.isArray(d?.passkey_host_update_hosts)) setPasskeyHostUpdateHosts(d?.passkey_host_update_hosts);
					setAuthLoading(false);
					rerender();
				},
			)
			.catch(() => {
				setAuthLoading(false);
				rerender();
			});
		void loadPasskeys();
	}, []);

	async function loadPasskeys(): Promise<void> {
		const reading = ++pkReadings.current;
		try {
			const response = await fetchOrThrow("/api/auth/passkeys");
			const { passkeys: read = [] }: { passkeys?: PasskeyEntry[] } = await response.json();
			if (reading !== pkReadings.current) return;
			setPasskeys(read);
			setHasPasskeys(read.length > 0);
			setPkLoadError(null);
		} catch (error) {
			if (reading === pkReadings.current) setPkLoadError(reasonOf(error));
		}
		setPkLoading(false);
		rerender();
	}

	async function refusePassword(response: Response): Promise<void> {
		if (response.status === 403) pwErrors.accept({ current: t("security.currentPasswordWrong") });
		else if (response.status === 423) pwErrors.refuse(t("security.passwordNotOfVault"));
		else pwErrors.refuse(await responseReason(response, t("security.passwordNotSaved")));
	}

	function onChangePw(e: Event): void {
		e.preventDefault();
		setPwMsg(null);
		const complete = pwErrors.accept({
			current: hasPassword && !curPw ? t("security.currentPasswordRequired") : null,
			new: newPw.length < 12 ? t("security.passwordMinLength") : null,
			confirm: newPw === confirmPw ? null : t("security.passwordsDoNotMatch"),
		});
		if (!complete) return;
		setPwSaving(true);
		setPwAwaitingReauth(false);
		const settingFirstPassword = !hasPassword;
		if (settingFirstPassword) deferNextPasswordChangedRedirect();
		const payload: { new_password: string; current_password?: string } = { new_password: newPw };
		if (hasPassword) payload.current_password = curPw;
		fetchAnswer("/api/auth/password/change", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		})
			.then((r) => {
				if (!r.ok) {
					return refusePassword(r).then(() => {
						clearPasswordChangedRedirectDeferral();
						setPwSaving(false);
						setPwAwaitingReauth(false);
						rerender();
					});
				}

				return r.json().then((data: { recovery_key?: string }) => {
					const hasRecoveryKey = !!data.recovery_key;
					setPwMsg(hasPassword ? t("security.passwordChanged") : t("security.passwordSet"));
					setCurPw("");
					setNewPw("");
					setConfirmPw("");
					setHasPassword(true);
					setSetupComplete(true);
					setAuthDisabled(false);
					if (hasRecoveryKey) {
						setPwRecoveryKey(data.recovery_key!);
						refreshGon();
					}
					return reloadIfAuthNowRequiresLogin({ reload: !hasRecoveryKey }).then((requiresLoginOrReloaded) => {
						if (hasRecoveryKey && requiresLoginOrReloaded) {
							setPwAwaitingReauth(true);
							setPwMsg(t("security.passwordSetSignIn"));
							setPwSaving(false);
							rerender();
							return;
						}
						clearPasswordChangedRedirectDeferral();
						setPwAwaitingReauth(false);
						if (!requiresLoginOrReloaded) notifyAuthStatusChanged();
						setPwSaving(false);
						rerender();
					});
				});
			})
			.catch((err: Error) => {
				clearPasswordChangedRedirectDeferral();
				pwErrors.refuse(reasonOf(err));
				setPwSaving(false);
				setPwAwaitingReauth(false);
				rerender();
			});
	}

	function onAddPasskey(event: Event): void {
		event.preventDefault();
		setPkMsg(null);
		setPkErr(null);
		if (isIpAddress()) {
			setPkErr(t("security.passkeyRequiresDomain", { hostname: location.hostname }));
			rerender();
			return;
		}
		let requestedRpId: string | undefined;
		const failed = t("security.failedToAddPasskey");
		fetchOrThrow("/api/auth/passkey/register/begin", { method: "POST" }, failed)
			.then((r) => r.json())
			.then((challenge) => {
				requestedRpId = relyingPartyOf(challenge);
				return createPasskey(challenge, pkName);
			})
			.then((passkey) => {
				return fetchAnswer("/api/auth/passkey/register/finish", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(passkey),
				});
			})
			.then((r) => {
				if (r.ok) {
					setPkName("");
					return reloadIfAuthNowRequiresLogin().then((reloaded) => {
						if (reloaded) return;
						return loadPasskeys().then(() => {
							setSetupComplete(true);
							setAuthDisabled(false);
							return refreshPasskeyHostStatus().then(() => {
								setPkMsg(t("security.passkeyAdded"));
								notifyAuthStatusChanged();
								rerender();
							});
						});
					});
				}
				return responseReason(r, failed).then((reason) => {
					setPkErr(reason);
					rerender();
				});
			})
			.catch((err: Error) => {
				let msg = reasonOf(err, failed);
				if (requestedRpId) {
					msg += t("security.passkeyOriginDetails", { rpId: requestedRpId, origin: location.origin });
				}
				setPkErr(msg);
				rerender();
			});
	}

	function onStartRename(id: number): void {
		setEditingPk(id);
		rerender();
	}

	function onCancelRename(id: number): void {
		setEditingPk((current) => (current === id ? null : current));
		setPkRefused((current) => (current?.id === id ? null : current));
		rerender();
	}

	/** Resolves to whether one passkey was changed. Its row says why it was refused. */
	async function changePasskey(id: number, init: RequestInit, failed: string): Promise<boolean> {
		setPkRefused(null);
		try {
			await fetchOrThrow(`/api/auth/passkeys/${id}`, init);
			return true;
		} catch (error) {
			setPkRefused({ id, reason: withReason(failed, error) });
			return false;
		}
	}

	async function onConfirmRename(passkey: PasskeyEntry, name: string): Promise<void> {
		const init = {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name }),
		};
		if (!(await changePasskey(passkey.id, init, t("security.passkeyRenameFailed", { name: passkey.name })))) return;
		setPasskeys((current) => current.map((other) => (other.id === passkey.id ? { ...other, name } : other)));
		// Leaving a field saves it, so another one may be open by now.
		setEditingPk((current) => (current === passkey.id ? null : current));
		await loadPasskeys();
	}

	async function onRemovePasskey(passkey: PasskeyEntry): Promise<void> {
		const last = passkeys.length === 1 && !hasPassword;
		const answer = await confirmAction({
			title: t("security.passkeyRemoveConfirm", { name: passkey.name }),
			text: last ? t("security.passkeyRemoveLastText") : t("security.passkeyRemoveText"),
			confirmLabel: t("security.passkeyRemoveAction"),
			tone: "danger",
		});
		if (!answer) return;
		const failed = t("security.passkeyRemoveFailed", { name: passkey.name });
		if (!(await changePasskey(passkey.id, { method: "DELETE" }, failed))) return;
		setPasskeys((current) => current.filter((other) => other.id !== passkey.id));
		setHasPasskeys(passkeys.length > 1);
		await loadPasskeys();
		await refreshPasskeyHostStatus();
		notifyAuthStatusChanged();
		rerender();
	}

	const [resetBusy, setResetBusy] = useState(false);
	const [resetErr, setResetErr] = useState<string | null>(null);

	async function onResetAuth(): Promise<void> {
		const answer = await confirmAction({
			title: t("security.removeAllAuthTitle"),
			text: t("security.removeAllAuthText"),
			confirmLabel: t("security.removeAllAuth"),
			tone: "danger",
		});
		if (!answer) return;
		setResetBusy(true);
		setResetErr(null);
		rerender();
		fetchOrThrow("/api/auth/reset", { method: "POST" }, t("security.authNotRemoved"))
			.then(() => window.location.reload())
			.catch((err: unknown) => {
				setResetErr(reasonOf(err));
				setResetBusy(false);
				rerender();
			});
	}

	const title = t("security.authentication");
	if (authLoading) {
		return (
			<Page scrolls title={title} width="narrow">
				<Loading />
			</Page>
		);
	}

	if (authDisabled && !localhostOnly) {
		return (
			<Page scrolls title={title} width="narrow">
				<Notice
					tone="error"
					title={t("security.authDisabled")}
					actions={
						<Button variant="primary" size="sm" onClick={() => window.location.assign("/onboarding")}>
							{t("security.setupAuth")}
						</Button>
					}
				>
					{t("security.authDisabledWarning")}
				</Notice>
			</Page>
		);
	}

	return (
		<Page scrolls title={title} width="narrow">
			{authDisabled && localhostOnly ? (
				<Notice tone="error" title={t("security.authDisabled")}>
					{t("security.localhostBypassNote")}
				</Notice>
			) : null}

			{localhostOnly && !hasPassword && !hasPasskeys && !authDisabled ? (
				<Notice tone="info">{t("security.localhostBypassNote")}</Notice>
			) : null}

			<Section title={hasPassword ? t("security.changePassword") : t("security.setPasswordTitle")}>
				<form noValidate className="flex flex-col gap-4" onSubmit={onChangePw}>
					{hasPassword ? (
						<TextField
							{...pwErrors.field("current")}
							type="password"
							autoComplete="current-password"
							required
							label={t("security.currentPassword")}
							value={curPw}
							onInput={setCurPw}
						/>
					) : null}
					<TextField
						{...pwErrors.field("new")}
						type="password"
						autoComplete="new-password"
						required
						label={hasPassword ? t("security.newPassword") : t("security.passwordLabel")}
						placeholder={t("security.passwordPlaceholder")}
						value={newPw}
						onInput={setNewPw}
					/>
					<TextField
						{...pwErrors.field("confirm")}
						type="password"
						autoComplete="new-password"
						required
						label={hasPassword ? t("security.confirmNewPassword") : t("security.confirmPassword")}
						value={confirmPw}
						onInput={setConfirmPw}
					/>
					<Actions>
						<Button type="submit" variant="primary" busy={pwSaving}>
							{pwSaving
								? hasPassword
									? t("security.changing")
									: t("security.settingPassword")
								: hasPassword
									? t("security.changePasswordBtn")
									: t("security.setPasswordBtn")}
						</Button>
						<FormMessage error={pwErrors.refusal} success={pwMsg} />
					</Actions>
				</form>
				{pwRecoveryKey ? (
					<SecretShownOnce
						title={t("security.vaultRecoveryKey")}
						text={t("security.recoveryKeyWarning")}
						label={t("security.recoveryKey")}
						secret={pwRecoveryKey}
						onClose={() => setPwRecoveryKey(null)}
						actions={
							pwAwaitingReauth ? (
								<Button
									variant="primary"
									size="sm"
									onClick={() => {
										clearPasswordChangedRedirectDeferral();
										window.location.assign("/login");
									}}
								>
									{t("security.continueToSignIn")}
								</Button>
							) : undefined
						}
					/>
				) : null}
			</Section>

			<Section
				title={t("security.passkeys")}
				hint={
					passkeyOrigins.length > 1
						? t("security.passkeyOrigins", {
								origins: formatList(passkeyOrigins.map((origin) => origin.replace(/^https?:\/\//, ""))),
							})
						: undefined
				}
			>
				{hasPasskeys && passkeyHostUpdateHosts.length > 0 ? (
					<Notice tone="warn" title={t("security.passkeyHostUpdateNeeded")}>
						{t("security.passkeyHostUpdateWarning", { hosts: formatList(passkeyHostUpdateHosts) })}
					</Notice>
				) : null}
				{pkLoading ? (
					<Loading />
				) : (
					<>
						{passkeys.length > 0 ? (
							<List label={t("security.passkeys")}>
								{passkeys.map((pk) => (
									<PasskeyRow
										key={pk.id}
										passkey={pk}
										editing={editingPk === pk.id}
										refused={pkRefused?.id === pk.id ? pkRefused.reason : null}
										onStartRename={() => onStartRename(pk.id)}
										onRename={(name) => void onConfirmRename(pk, name)}
										onCancelRename={() => onCancelRename(pk.id)}
										onRemove={() => void onRemovePasskey(pk)}
									/>
								))}
							</List>
						) : pkLoadError ? null : (
							<EmptyState compact title={t("security.noPasskeys")} />
						)}
						{pkLoadError ? (
							<RetryNotice title={t("security.passkeysLoadFailed")} onRetry={() => void loadPasskeys()}>
								{pkLoadError}
							</RetryNotice>
						) : null}
						<form className="flex flex-col gap-4" onSubmit={onAddPasskey}>
							<div className="flex flex-wrap items-end gap-x-2 gap-y-3">
								<TextField
									className="flex-1 basis-56"
									label={t("security.passkeyName")}
									placeholder={t("security.passkeyNamePlaceholder")}
									value={pkName}
									onInput={setPkName}
								/>
								<Button type="submit" variant="primary">
									{t("security.addPasskey")}
								</Button>
							</div>
							<FormMessage error={pkErr} success={pkMsg} />
						</form>
					</>
				)}
			</Section>

			<ApiKeys />

			<ExecAllowlist />

			{/* Only when there is something to remove. */}
			{setupComplete ? (
				<Card
					tone="danger"
					title={t("security.dangerZone")}
					footer={
						<>
							<FormMessage error={resetErr} />
							<Button variant="danger" busy={resetBusy} onClick={() => void onResetAuth()}>
								{resetBusy ? t("security.removing") : t("security.removeAllAuth")}
							</Button>
						</>
					}
				>
					<p className="text-body">{t("security.removeAllAuthWarning")}</p>
				</Card>
			) : null}
		</Page>
	);
}

interface PasskeyRowProps {
	passkey: PasskeyEntry;
	editing: boolean;
	refused: string | null;
	onStartRename: () => void;
	onRename: (name: string) => void;
	onCancelRename: () => void;
	onRemove: () => void;
}

function PasskeyRow(props: PasskeyRowProps): VNode {
	const { passkey, editing, refused, onStartRename, onRename, onCancelRename, onRemove } = props;
	const rename = useRef<HTMLSpanElement>(null);
	return (
		<ListRow
			title={
				editing ? (
					<InlineEdit
						value={passkey.name}
						label={translate("settings:security.passkeyName")}
						onCommit={onRename}
						onCancel={onCancelRename}
						returnFocus={rename}
					/>
				) : (
					passkey.name
				)
			}
			meta={<UtcTime value={passkey.created_at} />}
			nameActions
			actions={
				<>
					<span ref={rename} className="contents">
						<Button size="sm" onClick={onStartRename}>
							{translate("common:actions.rename")}
						</Button>
					</span>
					<Button variant="danger" size="sm" onClick={onRemove}>
						{translate("common:actions.remove")}
					</Button>
				</>
			}
			error={refused ? <RowFailure>{refused}</RowFailure> : null}
		/>
	);
}
