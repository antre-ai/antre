// ── Auth step (passkey + password setup) ─────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { ChoiceCards } from "../../components/ui/ChoiceCards";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { type FieldErrors, type FormErrors, useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Loading } from "../../components/ui/States";
import { formatList } from "../../format";
import { t, useTranslation } from "../../i18n";
import { fetchAnswer, fetchOrThrow, reasonOf, responseReason } from "../../refusal";
import { createPasskey, isIpAddress, relyingPartyOf } from "../../webauthn-helpers";
import { getLaunchSetupCode } from "../launch-setup-code";
import { ErrorPanel, ensureWsConnected, Step, StepActions } from "../shared";

type AuthMethod = "passkey" | "password";

const MIN_PASSWORD_LENGTH = 12;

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

const SETUP_CODE = "setup-code";

function checkNewPassword(password: string, confirm: string): FieldErrors {
	if (password.length < MIN_PASSWORD_LENGTH) return { password: t("onboarding:auth.passwordMinLength") };
	if (password !== confirm) return { "password-confirm": t("onboarding:auth.passwordsDoNotMatch") };
	return {};
}

interface NewPasswordFieldsProps {
	required?: boolean;
	password: string;
	confirm: string;
	errors: FormErrors;
	onPassword: (value: string) => void;
	onConfirm: (value: string) => void;
}

function NewPasswordFields({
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
				{...errors.field("password")}
				type="password"
				name="password"
				autoComplete="new-password"
				label={t("onboarding:auth.passwordLabel")}
				required={required}
				value={password}
				onInput={(value) => {
					// The confirmation may be right now.
					errors.clear();
					onPassword(value);
				}}
				placeholder={t("onboarding:auth.passwordPlaceholder")}
			/>
			<TextField
				{...errors.field("password-confirm")}
				type="password"
				name="confirm_password"
				autoComplete="new-password"
				label={t("onboarding:auth.confirmPassword")}
				required={required}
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
	const errors = useFormErrors("onboarding");
	const [saving, setSaving] = useState(false);
	const [loading, setLoading] = useState(true);
	const [passkeyOrigins, setPasskeyOrigins] = useState<string[]>([]);
	const [passkeyDone, setPasskeyDone] = useState(false);
	const [optPw, setOptPw] = useState("");
	const [optPwConfirm, setOptPwConfirm] = useState("");
	const [optPwSaving, setOptPwSaving] = useState(false);
	const [recoveryKey, setRecoveryKey] = useState<string | null>(null);

	const browserSupportsWebauthn = !!window.PublicKeyCredential;
	const passkeyEnabled = webauthnAvailable && browserSupportsWebauthn && !isIpAddress();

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

	function checkSetupCode(): FieldErrors {
		return codeRequired && setupCode.trim().length === 0 ? { [SETUP_CODE]: authT("auth.enterSetupCode") } : {};
	}

	async function showRefusal(response: Response, fallback: string): Promise<void> {
		const reason = await responseReason(response, fallback);
		// A 403 is a wrong code, or a setup that somebody else has done since.
		const status = response.status === 403 ? await readStatus() : {};
		setSaving(false);
		if (status.setup_complete) {
			setSignedOut(!status.authenticated);
		} else if (response.status === 403 && (codeRequired || status.setup_code_required)) {
			errors.accept({ [SETUP_CODE]: authT("auth.wrongSetupCode") });
		} else if (response.status === 410) {
			errors.accept({ [SETUP_CODE]: authT("auth.setupCodeExpired") });
		} else if (response.status === 429) {
			errors.refuse(t("login:pairing.tooManyAttempts"));
		} else {
			errors.refuse(reason);
		}
	}

	function onPasswordSubmit(e: Event): void {
		e.preventDefault();
		if (saving) return;
		if (errors.accept({ ...checkSetupCode(), ...checkNewPassword(password, confirm) })) setUp(password);
	}

	/** On the machine itself, the setup may end without a password. */
	function setUpWithoutPassword(): void {
		if (!saving && errors.accept(checkSetupCode())) setUp("");
	}

	function setUp(newPassword: string): void {
		setSaving(true);
		const body: Record<string, string> = newPassword ? { password: newPassword } : {};
		if (codeRequired) body.setup_code = setupCode.trim();
		fetchAnswer("/api/auth/setup", {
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
				errors.refuse(reasonOf(err));
				setSaving(false);
			});
	}

	function onPasskeyRegister(): void {
		if (!errors.accept(checkSetupCode())) return;
		setSaving(true);
		const codeBody: Record<string, string> = codeRequired ? { setup_code: setupCode.trim() } : {};
		let requestedRpId: string | undefined;
		fetchAnswer("/api/auth/setup/passkey/register/begin", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(codeBody),
		})
			.then(async (r) => {
				if (r.ok) return r.json();
				await showRefusal(r, authT("auth.passkeyRegistrationFailed"));
				throw new RefusalShown();
			})
			.then((challenge) => {
				requestedRpId = relyingPartyOf(challenge);
				return createPasskey(challenge, passkeyName);
			})
			.then((passkey) => {
				return fetchAnswer("/api/auth/setup/passkey/register/finish", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ ...passkey, ...codeBody }),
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
					errors.refuse(authT("auth.passkeyRegistrationCancelled"));
				} else {
					let msg = reasonOf(err, authT("auth.passkeyRegistrationError"));
					if (requestedRpId) {
						msg += t("settings:security.passkeyOriginDetails", {
							rpId: requestedRpId,
							origin: location.origin,
						});
					}
					errors.refuse(msg);
				}
				setSaving(false);
			});
	}

	function onOptionalPassword(e: Event): void {
		e.preventDefault();
		if (optPwSaving || !errors.accept(checkNewPassword(optPw, optPwConfirm))) return;
		setOptPwSaving(true);
		const init = {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ new_password: optPw }),
		};
		fetchOrThrow("/api/auth/password/change", init, authT("auth.failedToSetPassword"))
			.then(goOn)
			.catch((err: unknown) => {
				errors.refuse(reasonOf(err));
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
			? isIpAddress()
				? authT("auth.passkeyDisabledDomain")
				: undefined
			: authT("auth.passkeyDisabledBrowser")
		: authT("auth.passkeyDisabledServer");

	const originsHint =
		passkeyOrigins.length > 1 ? formatList(passkeyOrigins.map((o) => o.replace(/^https?:\/\//, ""))) : null;

	// ── After passkey registration: optional password ────────
	if (passkeyDone) {
		return (
			<Step key="passkey-done" title={title}>
				<Notice tone="ok">{authT("auth.passkeyRegistered")}</Notice>
				<p className="text-body text-ink-muted">{authT("auth.optionalPasswordAfterPasskey")}</p>
				<form onSubmit={onOptionalPassword} noValidate className="flex flex-col gap-4">
					<NewPasswordFields
						password={optPw}
						confirm={optPwConfirm}
						errors={errors}
						onPassword={setOptPw}
						onConfirm={setOptPwConfirm}
					/>
					{errors.refusal && <ErrorPanel message={errors.refusal} />}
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
					{...errors.field(SETUP_CODE)}
					label={authT("auth.setupCode")}
					hint={
						launchSetupCode && setupCode === launchSetupCode
							? authT("auth.setupCodePrefilledHint")
							: authT("auth.setupCodeHint")
					}
					autoCapitalize="characters"
					autoComplete="off"
					value={setupCode}
					onInput={setSetupCode}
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
						disabledReason: passkeyDisabledReason,
						badges: passkeyDisabledReason ? null : <Badge tone="accent">{authT("auth.recommended")}</Badge>,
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
					{errors.refusal && <ErrorPanel message={errors.refusal} />}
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
						required={!localhostOnly}
						password={password}
						confirm={confirm}
						errors={errors}
						onPassword={setPassword}
						onConfirm={setConfirm}
					/>
					{errors.refusal && <ErrorPanel message={errors.refusal} />}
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

			{method === null && errors.refusal && <ErrorPanel message={errors.refusal} />}
			{method === null && onSkip && <StepActions onSkip={onSkip} />}
		</Step>
	);
}
