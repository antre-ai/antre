// ── Vault (Encryption) section ──────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge, type Tone } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { TextField } from "../../components/ui/Input";
import { FormMessage, Notice } from "../../components/ui/Notice";
import * as gon from "../../gon";
import { refresh as refreshGon } from "../../gon";
import { t } from "../../i18n";
import { restartAndReload } from "../../restart";
import type { VaultStatus } from "../../types/gon";
import { rerender } from "./_shared";
import { SecretShownOnce } from "./SecretShownOnce";
import { SectionPage } from "./SectionPage";

/** Resolves to the answer, or throws the text of the refusal. */
async function postVault(action: string, body: object, failure: string): Promise<Response> {
	const response = await fetch(`/api/auth/vault/${action}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!response.ok) throw new Error((await response.text()) || failure);
	return response;
}

interface Submission {
	busy: boolean;
	error: string | null;
	run: (action: () => Promise<void>) => void;
}

/** A form that runs one request at a time and shows its own failure. */
function useSubmission(): Submission {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	function run(action: () => Promise<void>): void {
		setBusy(true);
		setError(null);
		action()
			.catch((failure: Error) => setError(failure.message))
			.finally(() => setBusy(false));
	}

	return { busy, error, run };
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
		<SectionPage title={t("settings:nav.items.vault")} width="narrow">
			<Notice
				tone="warn"
				title={t("settings:vault.offTitle")}
				actions={
					<>
						<Button size="sm" variant="primary" busy={restarting} onClick={onRestart}>
							{restarting ? t("settings:config.restarting") : t("settings:vault.restart")}
						</Button>
						<FormMessage error={error} />
					</>
				}
			>
				{t("settings:vault.offHint")}
			</Notice>
		</SectionPage>
	);
}

interface DisableVaultFormProps {
	/** The secrets cannot be read without the password. */
	sealed: boolean;
	onDisabled: () => void;
}

function DisableVaultForm({ sealed, onDisabled }: DisableVaultFormProps): VNode {
	const [password, setPassword] = useState("");
	const { busy, error, run } = useSubmission();
	const missing = sealed && !password.trim() ? t("settings:vault.needsPassword") : undefined;

	function onSubmit(event: Event): void {
		event.preventDefault();
		if (missing || busy) return;
		run(async () => {
			await postVault("disable", { password: password || undefined }, t("settings:vault.disableFailed"));
			setPassword("");
			onDisabled();
		});
	}

	return (
		<form onSubmit={onSubmit}>
			<Card
				tone="danger"
				title={t("settings:vault.disableTitle")}
				footer={
					<>
						<FormMessage error={error} />
						<Button type="submit" variant="danger" busy={busy} disabledReason={missing}>
							{busy ? t("settings:notifications.disabling") : t("settings:vault.decryptAndDisable")}
						</Button>
					</>
				}
			>
				<p className="text-body">{t("settings:vault.disableHint")}</p>
				{sealed ? (
					<TextField
						type="password"
						label={t("settings:vault.passwordWhileLocked")}
						autoComplete="current-password"
						value={password}
						onInput={setPassword}
					/>
				) : null}
			</Card>
		</form>
	);
}

interface UnlockFormProps {
	by: "password" | "recoveryKey";
	onUnlocked: () => void;
}

function UnlockForm({ by, onUnlocked }: UnlockFormProps): VNode {
	const [secret, setSecret] = useState("");
	const { busy, error, run } = useSubmission();
	const byPassword = by === "password";
	const missing = secret.trim()
		? undefined
		: byPassword
			? t("settings:vault.needsPassword")
			: t("settings:vault.needsRecoveryKey");

	function onSubmit(event: Event): void {
		event.preventDefault();
		if (missing || busy) return;
		run(async () => {
			const failure = t("settings:vault.unlockFailed");
			if (byPassword) await postVault("unlock", { password: secret }, failure);
			else await postVault("recovery", { recovery_key: secret }, failure);
			setSecret("");
			onUnlocked();
		});
	}

	return (
		<form onSubmit={onSubmit}>
			<Card
				title={byPassword ? t("settings:vault.unlockPassword") : t("settings:vault.unlockRecovery")}
				footer={
					<>
						<FormMessage error={error} />
						<Button type="submit" variant={byPassword ? "primary" : "neutral"} busy={busy} disabledReason={missing}>
							{busy ? t("settings:vault.unlocking") : t("settings:vault.unlock")}
						</Button>
					</>
				}
			>
				{byPassword ? (
					<TextField
						type="password"
						label={t("settings:vault.yourPassword")}
						autoComplete="current-password"
						value={secret}
						onInput={setSecret}
					/>
				) : (
					<TextField
						type="password"
						label={t("settings:security.recoveryKey")}
						placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
						mono
						value={secret}
						onInput={setSecret}
					/>
				)}
			</Card>
		</form>
	);
}

function VaultIntro(): VNode {
	return (
		<Notice tone="neutral">
			<div className="flex flex-col gap-2">
				<p>
					<RichText text={t("settings:vault.intro1")} />
				</p>
				<p>{t("settings:vault.intro2")}</p>
				<p>{t("settings:vault.intro3")}</p>
			</div>
		</Notice>
	);
}

interface VaultState {
	tone: Tone;
	label: string;
	detail: string;
}

function vaultState(vaultStatus: VaultStatus, hasPassword: boolean): VaultState {
	if (vaultStatus === "unsealed") {
		return { tone: "ok", label: t("settings:vault.statusUnlocked"), detail: t("settings:vault.detailUnlocked") };
	}
	if (vaultStatus === "sealed") {
		return { tone: "warn", label: t("settings:vault.statusLocked"), detail: t("settings:vault.detailLocked") };
	}
	const detail = hasPassword ? t("settings:vault.detailNotInit") : t("settings:vault.detailNoPassword");
	return { tone: "neutral", label: t("settings:vault.statusOff"), detail };
}

interface InitializeVaultFormProps {
	onInitialized: (recoveryKey: string | null, status: VaultStatus) => void;
}

function InitializeVaultForm({ onInitialized }: InitializeVaultFormProps): VNode {
	const [password, setPassword] = useState("");
	const { busy, error, run } = useSubmission();
	const missing = password.trim() ? undefined : t("settings:vault.needsPassword");

	function onSubmit(event: Event): void {
		event.preventDefault();
		if (missing || busy) return;
		run(async () => {
			const response = await postVault("initialize", { password }, t("settings:vault.initFailed"));
			const data = (await response.json()) as { recovery_key?: string; status?: VaultStatus };
			setPassword("");
			onInitialized(data.recovery_key || null, data.status || "sealed");
		});
	}

	return (
		<form onSubmit={onSubmit}>
			<Card
				title={t("settings:vault.initTitle")}
				footer={
					<>
						<FormMessage error={error} />
						<Button type="submit" variant="primary" busy={busy} disabledReason={missing}>
							{busy ? t("settings:vault.initializing") : t("settings:vault.initialize")}
						</Button>
					</>
				}
			>
				<p className="text-body">{t("settings:vault.initHint")}</p>
				<TextField
					type="password"
					label={t("settings:security.currentPassword")}
					autoComplete="current-password"
					value={password}
					onInput={setPassword}
				/>
			</Card>
		</form>
	);
}

export function VaultSection(): VNode {
	const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(gon.get("vault_status") ?? null);
	const [hasPassword, setHasPassword] = useState(gon.get("auth_has_password") === true);
	const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);
	const [message, setMessage] = useState<string | null>(null);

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

	function onInitialized(recoveryKey: string | null, status: VaultStatus): void {
		setNewRecoveryKey(recoveryKey);
		setVaultStatus(status);
		setMessage(recoveryKey ? null : t("settings:vault.initialized"));
		refreshGon();
	}

	function onUnlocked(): void {
		setMessage(t("settings:environment.vaultUnlocked"));
		refreshGon();
	}

	function onDisabled(): void {
		setMessage(null);
		gon.set("vault_status", "disabled_until_restart");
	}

	if (vaultStatus === "disabled_until_restart") return <RestartVaultState />;

	const title = t("settings:nav.items.vault");
	if (!vaultStatus || vaultStatus === "disabled") {
		return (
			<SectionPage title={title} subtitle={t("settings:vault.unavailable")} width="narrow">
				<FormMessage success={message} />
			</SectionPage>
		);
	}

	const state = vaultState(vaultStatus, hasPassword);
	const sealed = vaultStatus === "sealed";
	return (
		<SectionPage title={title} width="narrow">
			<VaultIntro />
			<div className="flex flex-wrap items-center gap-2">
				<Badge tone={state.tone}>{state.label}</Badge>
				<span className="text-caption text-ink-muted">{state.detail}</span>
			</div>
			{newRecoveryKey ? (
				<SecretShownOnce
					title={t("settings:vault.initialized")}
					text={t("settings:vault.keyOnce")}
					label={t("settings:security.recoveryKey")}
					secret={newRecoveryKey}
				/>
			) : null}
			<FormMessage success={message} />
			{sealed ? <UnlockForm key="password" by="password" onUnlocked={onUnlocked} /> : null}
			{sealed ? <UnlockForm key="recovery" by="recoveryKey" onUnlocked={onUnlocked} /> : null}
			{vaultStatus === "uninitialized" && hasPassword ? <InitializeVaultForm onInitialized={onInitialized} /> : null}
			{vaultStatus === "uninitialized" && !hasPassword ? (
				<div>
					<ButtonLink href="/settings/security">{t("settings:environment.setPassword")}</ButtonLink>
				</div>
			) : null}
			{sealed || vaultStatus === "unsealed" ? <DisableVaultForm sealed={sealed} onDisabled={onDisabled} /> : null}
		</SectionPage>
	);
}
