// ── Vault (Encryption) section ──────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { SectionHeading, StatusMessage } from "../../components/forms";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import * as gon from "../../gon";
import { refresh as refreshGon } from "../../gon";
import { t } from "../../i18n";
import { restartAndReload } from "../../restart";
import { targetValue } from "../../typed-events";
import type { VaultStatus } from "../../types/gon";
import { rerender } from "./_shared";

interface DisabledVaultStateProps {
	error: string | null;
	success: string | null;
}

function DisabledVaultState({ error, success }: DisabledVaultStateProps): VNode {
	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:nav.items.vault")} />
			<p className="text-xs text-[var(--muted)]">{t("settings:vault.unavailable")}</p>
			<StatusMessage error={error} success={success} />
		</div>
	);
}

/** The secrets are already decrypted; only the restart is left. */
function RestartVaultState(): VNode {
	const [restarting, setRestarting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function onRestart(): Promise<void> {
		setRestarting(true);
		setError(null);
		const failure = await restartAndReload();
		if (!failure) return;
		setError(failure);
		setRestarting(false);
	}

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:nav.items.vault")} />
			<div className="max-w-form">
				<Notice
					tone="warn"
					title={t("settings:vault.offTitle")}
					actions={
						<Button size="sm" variant="primary" busy={restarting} onClick={onRestart}>
							{restarting ? t("settings:config.restarting") : t("settings:vault.restart")}
						</Button>
					}
				>
					{t("settings:vault.offHint")}
				</Notice>
			</div>
			<StatusMessage error={error} success={null} />
		</div>
	);
}

interface DisableVaultFormProps {
	vaultStatus: string;
	onDisabled: () => void;
	onError: (message: string) => void;
}

function DisableVaultForm({ vaultStatus, onDisabled, onError }: DisableVaultFormProps): VNode {
	const [disablePw, setDisablePw] = useState("");
	const [disabling, setDisabling] = useState(false);
	const needsPassword = vaultStatus === "sealed";

	function onDisableVault(e: Event): void {
		e.preventDefault();
		setDisabling(true);
		rerender();
		fetch("/api/auth/vault/disable", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ password: disablePw || undefined }),
		})
			.then((r) => {
				if (r.ok) {
					setDisablePw("");
					onDisabled();
					return;
				}
				return r.text().then((text) => onError(text || t("settings:vault.disableFailed")));
			})
			.catch((error: Error) => onError(error.message))
			.finally(() => {
				setDisabling(false);
				rerender();
			});
	}

	return (
		<form onSubmit={onDisableVault} className="mt-6 rounded border border-red-900/50 bg-red-950/20 p-3">
			<div className="text-sm font-semibold text-red-200">{t("settings:vault.disableTitle")}</div>
			<p className="my-2 text-xs leading-relaxed text-[var(--muted)]">{t("settings:vault.disableHint")}</p>
			{needsPassword ? (
				<input
					type="password"
					className="provider-key-input mb-2 w-full"
					value={disablePw}
					onInput={(event: Event) => setDisablePw(targetValue(event))}
					placeholder={t("settings:vault.passwordWhileLocked")}
				/>
			) : null}
			<button
				type="submit"
				className="provider-btn provider-btn-danger"
				disabled={disabling || (needsPassword && !disablePw.trim())}
			>
				{disabling ? t("settings:notifications.disabling") : t("settings:vault.decryptAndDisable")}
			</button>
		</form>
	);
}

interface UnlockFormsProps {
	unlockPw: string;
	recoveryKey: string;
	unlockingPw: boolean;
	unlockingRk: boolean;
	onUnlockPw: (event: Event) => void;
	onUnlockRecovery: (event: Event) => void;
	onUnlockPwInput: (value: string) => void;
	onRecoveryKeyInput: (value: string) => void;
}

function UnlockForms({
	unlockPw,
	recoveryKey,
	unlockingPw,
	unlockingRk,
	onUnlockPw,
	onUnlockRecovery,
	onUnlockPwInput,
	onRecoveryKeyInput,
}: UnlockFormsProps): VNode {
	return (
		<div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
			<form onSubmit={onUnlockPw} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
				<div className="text-xs text-[var(--muted)]">{t("settings:vault.unlockPassword")}</div>
				<div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
					<input
						type="password"
						className="provider-key-input"
						style={{ flex: 1 }}
						value={unlockPw}
						onInput={(e: Event) => onUnlockPwInput(targetValue(e))}
						placeholder={t("settings:vault.yourPassword")}
					/>
					<button type="submit" className="provider-btn" disabled={unlockingPw || !unlockPw.trim()}>
						{unlockingPw ? t("settings:vault.unlocking") : t("settings:vault.unlock")}
					</button>
				</div>
			</form>
			<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
				<div style={{ flex: 1, borderTop: "1px solid var(--border)" }} />
				<span className="text-xs text-[var(--muted)]">{t("settings:memory.or")}</span>
				<div style={{ flex: 1, borderTop: "1px solid var(--border)" }} />
			</div>
			<form onSubmit={onUnlockRecovery} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
				<div className="text-xs text-[var(--muted)]">{t("settings:vault.unlockRecovery")}</div>
				<div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
					<input
						type="password"
						className="provider-key-input"
						style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: ".78rem" }}
						value={recoveryKey}
						onInput={(e: Event) => onRecoveryKeyInput(targetValue(e))}
						placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
					/>
					<button type="submit" className="provider-btn" disabled={unlockingRk || !recoveryKey.trim()}>
						{unlockingRk ? t("settings:vault.unlocking") : t("settings:vault.unlock")}
					</button>
				</div>
			</form>
		</div>
	);
}

function VaultIntro(): VNode {
	return (
		<div className="rounded border border-[var(--border)] bg-[var(--surface2)] p-3 mb-4">
			<p className="text-xs text-[var(--muted)] leading-relaxed m-0 mb-1.5">
				<RichText text={t("settings:vault.intro1")} />
			</p>
			<p className="text-xs text-[var(--muted)] leading-relaxed m-0 mb-1.5">{t("settings:vault.intro2")}</p>
			<p className="text-xs text-[var(--muted)] leading-relaxed m-0">{t("settings:vault.intro3")}</p>
		</div>
	);
}

interface VaultStatusRowProps {
	vaultStatus: VaultStatus;
	hasPassword: boolean;
}

function VaultStatusRow({ vaultStatus, hasPassword }: VaultStatusRowProps): VNode {
	const label =
		vaultStatus === "unsealed"
			? t("settings:vault.statusUnlocked")
			: vaultStatus === "sealed"
				? t("settings:vault.statusLocked")
				: t("settings:vault.statusOff");
	const detail =
		vaultStatus === "unsealed"
			? t("settings:vault.detailUnlocked")
			: vaultStatus === "sealed"
				? t("settings:vault.detailLocked")
				: hasPassword
					? t("settings:vault.detailNotInit")
					: t("settings:vault.detailNoPassword");
	return (
		<div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
			<span
				className={`provider-item-badge ${vaultStatus === "unsealed" ? "configured" : vaultStatus === "sealed" ? "warning" : "muted"}`}
			>
				{label}
			</span>
			<span className="text-xs text-[var(--muted)]">{detail}</span>
		</div>
	);
}

interface InitializeVaultFormProps {
	password: string;
	initializing: boolean;
	recoveryKey: string | null;
	onPasswordInput: (value: string) => void;
	onInitialize: (event: Event) => void;
}

function InitializeVaultForm({
	password,
	initializing,
	recoveryKey,
	onPasswordInput,
	onInitialize,
}: InitializeVaultFormProps): VNode {
	return (
		<div className="mt-3 rounded border border-[var(--border)] bg-[var(--surface2)] p-3">
			{recoveryKey ? (
				<>
					<div className="text-sm font-semibold text-[var(--text)]">{t("settings:vault.initialized")}</div>
					<p className="my-2 text-xs leading-relaxed text-[var(--muted)]">{t("settings:vault.keyOnce")}</p>
					<code className="block select-all rounded border border-[var(--border)] bg-[var(--bg)] p-2 font-mono text-xs">
						{recoveryKey}
					</code>
				</>
			) : (
				<form onSubmit={onInitialize}>
					<div className="text-sm font-semibold text-[var(--text)]">{t("settings:vault.initTitle")}</div>
					<p className="my-2 text-xs leading-relaxed text-[var(--muted)]">{t("settings:vault.initHint")}</p>
					<div className="flex items-center gap-2">
						<input
							type="password"
							className="provider-key-input flex-1"
							value={password}
							onInput={(event: Event) => onPasswordInput(targetValue(event))}
							placeholder={t("settings:security.currentPassword")}
						/>
						<button type="submit" className="provider-btn" disabled={initializing || !password.trim()}>
							{initializing ? t("settings:vault.initializing") : t("settings:vault.initialize")}
						</button>
					</div>
				</form>
			)}
		</div>
	);
}

export function VaultSection(): VNode {
	const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(gon.get("vault_status") ?? null);
	const [hasPassword, setHasPassword] = useState(gon.get("auth_has_password") === true);
	const [unlockPw, setUnlockPw] = useState("");
	const [recoveryKey, setRecoveryKey] = useState("");
	const [initializePw, setInitializePw] = useState("");
	const [initializeRecoveryKey, setInitializeRecoveryKey] = useState<string | null>(null);
	const [msg, setMsg] = useState<string | null>(null);
	const [err, setErr] = useState<string | null>(null);
	const [unlockingPw, setUnlockingPw] = useState(false);
	const [unlockingRk, setUnlockingRk] = useState(false);
	const [initializing, setInitializing] = useState(false);

	useEffect(() => {
		const onVaultStatusChange = (val: VaultStatus | undefined): void => {
			setVaultStatus(val ?? null);
			rerender();
		};
		const onAuthHasPasswordChange = (val: boolean): void => {
			setHasPassword(val === true);
			rerender();
		};
		gon.onChange("vault_status", onVaultStatusChange);
		gon.onChange("auth_has_password", onAuthHasPasswordChange);
		return () => {
			gon.offChange("vault_status", onVaultStatusChange);
			gon.offChange("auth_has_password", onAuthHasPasswordChange);
		};
	}, []);

	function onInitializeVault(e: Event): void {
		e.preventDefault();
		if (!initializePw.trim()) return;
		setErr(null);
		setMsg(null);
		setInitializing(true);
		rerender();
		fetch("/api/auth/vault/initialize", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ password: initializePw }),
		})
			.then((r) => {
				if (!r.ok) return r.text().then((text) => setErr(text || t("settings:vault.initFailed")));
				return r.json().then((data: { recovery_key?: string; status?: VaultStatus }) => {
					setInitializePw("");
					setInitializeRecoveryKey(data.recovery_key || null);
					setVaultStatus(data.status || "sealed");
					setMsg(t("settings:vault.initialized"));
					refreshGon();
				});
			})
			.catch((error: Error) => setErr(error.message))
			.finally(() => {
				setInitializing(false);
				rerender();
			});
	}

	function onUnlockPw(e: Event): void {
		e.preventDefault();
		if (!unlockPw.trim()) return;
		setErr(null);
		setMsg(null);
		setUnlockingPw(true);
		rerender();
		doUnlock("/api/auth/vault/unlock", { password: unlockPw }, () => setUnlockingPw(false));
	}

	function onUnlockRecovery(e: Event): void {
		e.preventDefault();
		if (!recoveryKey.trim()) return;
		setErr(null);
		setMsg(null);
		setUnlockingRk(true);
		rerender();
		doUnlock("/api/auth/vault/recovery", { recovery_key: recoveryKey }, () => setUnlockingRk(false));
	}

	function doUnlock(url: string, body: Record<string, string>, done: () => void): void {
		fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		})
			.then((r) => {
				if (r.ok) {
					setMsg(t("settings:environment.vaultUnlocked"));
					setUnlockPw("");
					setRecoveryKey("");
					refreshGon();
				} else {
					return r.text().then((text) => setErr(text || t("settings:vault.unlockFailed")));
				}
				done();
				rerender();
			})
			.catch((error: Error) => {
				setErr(error.message);
				done();
				rerender();
			});
	}

	if (vaultStatus === "disabled_until_restart") return <RestartVaultState />;
	if (!vaultStatus || vaultStatus === "disabled") {
		return <DisabledVaultState error={err} success={msg} />;
	}

	function onVaultDisabled(): void {
		setErr(null);
		setMsg(null);
		gon.set("vault_status", "disabled_until_restart");
	}

	function onVaultDisableError(message: string): void {
		setMsg(null);
		setErr(message);
	}

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:nav.items.vault")} />

			<div style={{ maxWidth: "600px" }}>
				<VaultIntro />
				<VaultStatusRow vaultStatus={vaultStatus} hasPassword={hasPassword} />

				{vaultStatus === "sealed" ? (
					<UnlockForms
						unlockPw={unlockPw}
						recoveryKey={recoveryKey}
						unlockingPw={unlockingPw}
						unlockingRk={unlockingRk}
						onUnlockPw={onUnlockPw}
						onUnlockRecovery={onUnlockRecovery}
						onUnlockPwInput={setUnlockPw}
						onRecoveryKeyInput={setRecoveryKey}
					/>
				) : null}

				{initializeRecoveryKey || (vaultStatus === "uninitialized" && hasPassword) ? (
					<InitializeVaultForm
						password={initializePw}
						initializing={initializing}
						recoveryKey={initializeRecoveryKey}
						onPasswordInput={setInitializePw}
						onInitialize={onInitializeVault}
					/>
				) : null}

				{vaultStatus === "uninitialized" && !hasPassword ? (
					<div style={{ marginTop: "4px" }}>
						<a
							href="/settings/security"
							className="provider-btn provider-btn-secondary"
							style={{ fontSize: ".75rem", textDecoration: "none", display: "inline-block" }}
						>
							{t("settings:environment.setPassword")}
						</a>
					</div>
				) : null}

				{vaultStatus === "unsealed" || vaultStatus === "sealed" ? (
					<DisableVaultForm vaultStatus={vaultStatus} onDisabled={onVaultDisabled} onError={onVaultDisableError} />
				) : null}

				<StatusMessage error={err} success={msg} />
			</div>
		</div>
	);
}
