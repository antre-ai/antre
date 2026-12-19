// ── Auth step (passkey + password setup) ─────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { ChoiceCards } from "../../components/ui/ChoiceCards";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { TextField } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Loading } from "../../components/ui/States";
import { t, useTranslation } from "../../i18n";
import { detectPasskeyName } from "../../passkey-detect";
import { prepareCreationOptions } from "../../webauthn-helpers";
import { getLaunchSetupCode } from "../launch-setup-code";
import { bufferToBase64, ErrorPanel, ensureWsConnected, Step, StepActions } from "../shared";

type AuthMethod = "passkey" | "password";

const MIN_PASSWORD_LENGTH = 12;

const SETUP_CODE_ID = "onboarding-setup-code";
const PASSWORD_ID = "onboarding-password";
const PASSKEY_PASSWORD_ID = "onboarding-passkey-password";

interface AuthStatus {
	authenticated?: boolean;
	setup_code_required?: boolean;
	localhost_only?: boolean;
	webauthn_available?: boolean;
	passkey_origins?: string[];
	setup_complete?: boolean;
}

/** Leaves the passkey registration once its refusal is on the screen. */
class RefusalShown extends Error {}

/** What is wrong with each field of the form. */
interface AuthFieldErrors {
	code?: string;
	password?: string;
	confirm?: string;
}

function checkNewPassword(password: string, confirm: string): AuthFieldErrors {
	if (password.length < MIN_PASSWORD_LENGTH) return { password: t("onboarding:auth.passwordMinLength") };
	if (password !== confirm) return { confirm: t("onboarding:auth.passwordsDoNotMatch") };
	return {};
}

interface NewPasswordFieldsProps {
	/** Of the password; the confirmation adds `-confirm`. */
	id: string;
	required?: boolean;
	password: string;
	confirm: string;
	errors: AuthFieldErrors;
	onPassword: (value: string) => void;
	onConfirm: (value: string) => void;
}

function NewPasswordFields({
	id,
	required,
	password,
	confirm,
	errors,
	onPassword,
	onConfirm,
}: NewPasswordFieldsProps): VNode {
	return (
		<>
			<TextField
				id={id}
				type="password"
				name="password"
				autoComplete="new-password"
				label={t("onboarding:auth.passwordLabel")}
				required={required}
				error={errors.password}
				value={password}
				onInput={onPassword}
				placeholder={t("onboarding:auth.passwordPlaceholder")}
			/>
			<TextField
				id={`${id}-confirm`}
				type="password"
				name="confirm_password"
				autoComplete="new-password"
				label={t("onboarding:auth.confirmPassword")}
				required={required}
				error={errors.confirm}
				value={confirm}
				onInput={onConfirm}
				placeholder={t("onboarding:auth.confirmPasswordPlaceholder")}
			/>
		</>
	);
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: auth step handles passkey+password+code flows
export function AuthStep({ onNext, skippable }: { onNext: () => void; skippable: boolean }): VNode {
	const { t: authT } = useTranslation("onboarding");
	const [method, setMethod] = useState<AuthMethod | null>(null);
	const [password, setPassword] = useState("");
	const [confirm, setConfirm] = useState("");
	const launchSetupCode = getLaunchSetupCode();
	const [setupCode, setSetupCode] = useState(launchSetupCode ?? "");
	const [passkeyName, setPasskeyName] = useState("");
	const [codeRequired, setCodeRequired] = useState(false);
	const [localhostOnly, setLocalhostOnly] = useState(false);
	const [webauthnAvailable, setWebauthnAvailable] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
	const [saving, setSaving] = useState(false);
	const [loading, setLoading] = useState(true);
	const [passkeyOrigins, setPasskeyOrigins] = useState<string[]>([]);
	const [passkeyDone, setPasskeyDone] = useState(false);
	const [optPw, setOptPw] = useState("");
	const [optPwConfirm, setOptPwConfirm] = useState("");
	const [optPwSaving, setOptPwSaving] = useState(false);
	const [recoveryKey, setRecoveryKey] = useState<string | null>(null);

	const isIpAddress = /^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) || location.hostname.startsWith("[");
	const browserSupportsWebauthn = !!window.PublicKeyCredential;
	const passkeyEnabled = webauthnAvailable && browserSupportsWebauthn && !isIpAddress;

	const [setupComplete, setSetupComplete] = useState(false);
	const [signedOut, setSignedOut] = useState(false);

	function readStatus(): Promise<AuthStatus> {
		return fetch("/api/auth/status")
			.then((r) => r.json())
			.then((data: AuthStatus) => {
				if (data.setup_code_required) setCodeRequired(true);
				if (data.localhost_only) setLocalhostOnly(true);
				if (data.webauthn_available) setWebauthnAvailable(true);
				if (data.passkey_origins) setPasskeyOrigins(data.passkey_origins);
				if (data.setup_complete) setSetupComplete(true);
				return data;
			})
			.catch(() => ({}));
	}

	useEffect(() => {
		readStatus().then(() => setLoading(false));
	}, []);

	// Pre-select passkey when available (easier than passwords)
	useEffect(() => {
		if (passkeyEnabled && method === null) setMethod("passkey");
	}, [passkeyEnabled]);

	/** Shows what is wrong beside its field, and says whether everything is right. */
	function accept(errors: AuthFieldErrors): boolean {
		setError(null);
		setFieldErrors(errors);
		if (Object.keys(errors).length === 0) return true;
		const passwordId = passkeyDone ? PASSKEY_PASSWORD_ID : PASSWORD_ID;
		const wrong = errors.code ? SETUP_CODE_ID : errors.password ? passwordId : `${passwordId}-confirm`;
		document.getElementById(wrong)?.focus();
		return false;
	}

	function checkSetupCode(): AuthFieldErrors {
		return codeRequired && setupCode.trim().length === 0 ? { code: authT("auth.enterSetupCode") } : {};
	}

	/** The server answers a refusal in English, or with JSON. */
	async function showRefusal(response: Response, fallback: string): Promise<void> {
		const text = await response.text();
		// A 403 is a wrong code, or a setup that somebody else has done since.
		const status = response.status === 403 ? await readStatus() : {};
		setSaving(false);
		if (status.setup_complete) {
			setSignedOut(!status.authenticated);
		} else if (response.status === 403 && (codeRequired || status.setup_code_required)) {
			accept({ code: authT("auth.wrongSetupCode") });
		} else if (response.status === 410) {
			accept({ code: authT("auth.setupCodeExpired") });
		} else if (response.status === 429) {
			setError(t("login:pairing.tooManyAttempts"));
		} else {
			setError(text || fallback);
		}
	}

	function onPasswordSubmit(e: Event): void {
		e.preventDefault();
		if (saving) return;
		if (accept({ ...checkNewPassword(password, confirm), ...checkSetupCode() })) setUp(password);
	}

	/** On the machine itself, the setup may end without a password. */
	function setUpWithoutPassword(): void {
		if (!saving && accept(checkSetupCode())) setUp("");
	}

	function setUp(newPassword: string): void {
		setSaving(true);
		const body: Record<string, string> = newPassword ? { password: newPassword } : {};
		if (codeRequired) body.setup_code = setupCode.trim();
		fetch("/api/auth/setup", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		})
			.then((r) => {
				if (r.ok) {
					ensureWsConnected();
					return r
						.json()
						.then((data: { recovery_key?: string }) => {
							if (data.recovery_key) {
								setRecoveryKey(data.recovery_key);
								setSaving(false);
							} else {
								onNext();
							}
						})
						.catch(() => onNext());
				}
				return showRefusal(r, authT("auth.setupFailed"));
			})
			.catch((err: Error) => {
				setError(err.message);
				setSaving(false);
			});
	}

	function onPasskeyRegister(): void {
		if (!accept(checkSetupCode())) return;
		setSaving(true);
		const codeBody: Record<string, string> = codeRequired ? { setup_code: setupCode.trim() } : {};
		let requestedRpId: string | null = null;
		fetch("/api/auth/setup/passkey/register/begin", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(codeBody),
		})
			.then(async (r) => {
				if (r.ok) return r.json();
				await showRefusal(r, authT("auth.passkeyRegistrationFailed"));
				throw new RefusalShown();
			})
			.then((data: { options: Record<string, unknown>; challenge_id: string }) => {
				const pk = data.options.publicKey as Record<string, unknown>;
				requestedRpId = (pk.rp as Record<string, string>)?.id || null;
				const publicKey = prepareCreationOptions(pk);
				return navigator.credentials
					.create({ publicKey })
					.then((cred) => ({ cred: cred as PublicKeyCredential, challengeId: data.challenge_id }));
			})
			.then(({ cred, challengeId }) => {
				const attestation = cred.response as AuthenticatorAttestationResponse;
				const body: {
					challenge_id: string;
					name: string;
					credential: {
						id: string;
						rawId: string;
						type: string;
						response: { attestationObject: string; clientDataJSON: string };
					};
					setup_code?: string;
				} = {
					challenge_id: challengeId,
					name: passkeyName.trim() || detectPasskeyName(cred),
					credential: {
						id: cred.id,
						rawId: bufferToBase64(cred.rawId),
						type: cred.type,
						response: {
							attestationObject: bufferToBase64(attestation.attestationObject),
							clientDataJSON: bufferToBase64(attestation.clientDataJSON),
						},
					},
				};
				if (codeRequired) body.setup_code = setupCode.trim();
				return fetch("/api/auth/setup/passkey/register/finish", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				});
			})
			.then((r) => {
				if (!r.ok) return showRefusal(r, authT("auth.passkeyRegistrationError"));
				ensureWsConnected();
				setSaving(false);
				setPasskeyDone(true);
			})
			.catch((err: Error & { name?: string }) => {
				if (err instanceof RefusalShown) return;
				if (err.name === "NotAllowedError") {
					setError(authT("auth.passkeyRegistrationCancelled"));
				} else {
					let msg = err.message || authT("auth.passkeyRegistrationError");
					if (requestedRpId) {
						msg += t("settings:security.passkeyOriginDetails", {
							rpId: requestedRpId,
							origin: location.origin,
						});
					}
					setError(msg);
				}
				setSaving(false);
			});
	}

	function onOptionalPassword(e: Event): void {
		e.preventDefault();
		if (optPwSaving || !accept(checkNewPassword(optPw, optPwConfirm))) return;
		setOptPwSaving(true);
		fetch("/api/auth/password/change", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ new_password: optPw }),
		})
			.then((r) => {
				if (r.ok) {
					ensureWsConnected();
					onNext();
				} else {
					return r.text().then((txt: string) => {
						setError(txt || authT("auth.failedToSetPassword"));
						setOptPwSaving(false);
					});
				}
			})
			.catch((err: Error) => {
				setError(err.message);
				setOptPwSaving(false);
			});
	}

	function goOn(): void {
		ensureWsConnected();
		onNext();
	}

	function signIn(): void {
		window.location.assign("/login");
	}

	const title = authT("auth.secureYourInstance");

	if (loading) return <Loading block label={authT("auth.checkingAuth")} />;

	// Setup already complete (passkeys/password configured) — let user proceed.
	if (setupComplete) {
		return (
			<Step key="configured" title={title}>
				<Notice tone="ok">{authT("auth.authenticationConfigured")}</Notice>
				<StepActions>
					<Button variant="primary" size="lg" onClick={signedOut ? signIn : goOn}>
						{signedOut ? t("login:signIn") : t("common:actions.continue")}
					</Button>
				</StepActions>
			</Step>
		);
	}

	// ── Recovery key display after vault initialization ────
	if (recoveryKey) {
		return (
			<Step key="recovery-key" title={title}>
				<Notice tone="ok">{authT("auth.passwordSetVaultInitialized")}</Notice>
				<Notice tone="warn" title={authT("auth.recoveryKey")}>
					<div className="flex flex-col gap-3">
						<p>{authT("auth.recoveryKeyWarning")}</p>
						<CodeBlock label={authT("auth.recoveryKey")} text={recoveryKey} wrap data-testid="recovery-key" />
					</div>
				</Notice>
				<StepActions>
					<Button variant="primary" size="lg" onClick={onNext}>
						{t("common:actions.continue")}
					</Button>
				</StepActions>
			</Step>
		);
	}

	const passkeyDisabledReason = webauthnAvailable
		? browserSupportsWebauthn
			? isIpAddress
				? authT("auth.passkeyDisabledDomain")
				: null
			: authT("auth.passkeyDisabledBrowser")
		: authT("auth.passkeyDisabledServer");

	const originsHint =
		passkeyOrigins.length > 1 ? passkeyOrigins.map((o) => o.replace(/^https?:\/\//, "")).join(", ") : null;

	// ── After passkey registration: optional password ────────
	if (passkeyDone) {
		return (
			<Step key="passkey-done" title={title}>
				<Notice tone="ok">{authT("auth.passkeyRegistered")}</Notice>
				<p className="text-body text-ink-muted">{authT("auth.optionalPasswordAfterPasskey")}</p>
				<form onSubmit={onOptionalPassword} noValidate className="flex flex-col gap-4">
					<NewPasswordFields
						id={PASSKEY_PASSWORD_ID}
						password={optPw}
						confirm={optPwConfirm}
						errors={fieldErrors}
						onPassword={(value) => {
							setOptPw(value);
							setFieldErrors({});
						}}
						onConfirm={(value) => {
							setOptPwConfirm(value);
							setFieldErrors({});
						}}
					/>
					{error && <ErrorPanel message={error} />}
					<StepActions onSkip={goOn}>
						<Button
							type="submit"
							variant="primary"
							size="lg"
							busy={optPwSaving}
							disabledReason={optPw ? undefined : authT("auth.passwordFirst")}
						>
							{optPwSaving ? authT("auth.setting") : authT("auth.setPasswordAndContinue")}
						</Button>
					</StepActions>
				</form>
			</Step>
		);
	}

	// ── Method selection ─────────────────────────────────────
	const onSkip = skippable ? onNext : localhostOnly ? setUpWithoutPassword : null;
	return (
		<Step
			title={title}
			description={localhostOnly ? authT("auth.chooseHowToSecureWithVault") : authT("auth.chooseHowToSecureRequired")}
		>
			{codeRequired && (
				<TextField
					id={SETUP_CODE_ID}
					label={authT("auth.setupCode")}
					error={fieldErrors.code}
					hint={
						launchSetupCode && setupCode === launchSetupCode
							? authT("auth.setupCodePrefilledHint")
							: authT("auth.setupCodeHint")
					}
					autoCapitalize="characters"
					autoComplete="off"
					value={setupCode}
					onInput={(value) => {
						setSetupCode(value);
						setFieldErrors({});
					}}
					placeholder={authT("auth.setupCodeFromTerminal")}
				/>
			)}

			<ChoiceCards<AuthMethod>
				label={title}
				layout="list"
				value={method}
				onChange={setMethod}
				options={[
					{
						value: "passkey",
						title: authT("auth.passkey"),
						meta: authT("auth.usePasskey"),
						disabled: !passkeyEnabled,
						badges: passkeyDisabledReason ? (
							<Badge>{passkeyDisabledReason}</Badge>
						) : (
							<Badge tone="accent">{authT("auth.recommended")}</Badge>
						),
					},
					{ value: "password", title: authT("auth.passwordLabel"), meta: authT("auth.passwordVaultDescription") },
				]}
			/>

			{method === "passkey" && (
				<>
					<TextField
						label={authT("auth.passkeyName")}
						hint={originsHint ? authT("auth.passkeyOrigins", { origins: originsHint }) : undefined}
						value={passkeyName}
						onInput={setPasskeyName}
						placeholder={authT("auth.passkeyNamePlaceholder")}
					/>
					{error && <ErrorPanel message={error} />}
					<StepActions onSkip={onSkip}>
						<Button variant="primary" size="lg" busy={saving} onClick={onPasskeyRegister}>
							{saving ? authT("auth.registering") : authT("auth.registerPasskey")}
						</Button>
					</StepActions>
				</>
			)}

			{method === "password" && (
				<form onSubmit={onPasswordSubmit} noValidate className="flex flex-col gap-4">
					<NewPasswordFields
						id={PASSWORD_ID}
						required={!localhostOnly}
						password={password}
						confirm={confirm}
						errors={fieldErrors}
						onPassword={(value) => {
							setPassword(value);
							setFieldErrors({});
						}}
						onConfirm={(value) => {
							setConfirm(value);
							setFieldErrors({});
						}}
					/>
					{error && <ErrorPanel message={error} />}
					<StepActions onSkip={onSkip}>
						<Button
							type="submit"
							variant="primary"
							size="lg"
							busy={saving}
							disabledReason={password ? undefined : authT("auth.passwordFirst")}
						>
							{saving ? authT("auth.settingUp") : authT("auth.setPassword")}
						</Button>
					</StepActions>
				</form>
			)}

			{method === null && error && <ErrorPanel message={error} />}
			{method === null && onSkip && <StepActions onSkip={onSkip} />}
		</Step>
	);
}
