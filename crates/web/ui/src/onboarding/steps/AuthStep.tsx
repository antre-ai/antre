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

	useEffect(() => {
		fetch("/api/auth/status")
			.then((r) => r.json())
			.then(
				(data: {
					setup_code_required?: boolean;
					localhost_only?: boolean;
					webauthn_available?: boolean;
					passkey_origins?: string[];
					setup_complete?: boolean;
				}) => {
					if (data.setup_code_required) setCodeRequired(true);
					if (data.localhost_only) setLocalhostOnly(true);
					if (data.webauthn_available) setWebauthnAvailable(true);
					if (data.passkey_origins) setPasskeyOrigins(data.passkey_origins);
					if (data.setup_complete) setSetupComplete(true);
					setLoading(false);
				},
			)
			.catch(() => setLoading(false));
	}, []);

	// Pre-select passkey when available (easier than passwords)
	useEffect(() => {
		if (passkeyEnabled && method === null) setMethod("passkey");
	}, [passkeyEnabled]);

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: password+code validation
	function onPasswordSubmit(e: Event): void {
		e.preventDefault();
		if (saving) return;
		setError(null);
		if (password.length > 0 || !localhostOnly) {
			if (password.length < 12) {
				setError(authT("auth.passwordMinLength"));
				return;
			}
			if (password !== confirm) {
				setError(authT("auth.passwordsDoNotMatch"));
				return;
			}
		}
		if (codeRequired && setupCode.trim().length === 0) {
			setError(authT("auth.enterSetupCode"));
			return;
		}
		setSaving(true);
		const body: Record<string, string> = password ? { password } : {};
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
				} else {
					return r.text().then((txt: string) => {
						setError(txt || authT("auth.setupFailed"));
						setSaving(false);
					});
				}
			})
			.catch((err: Error) => {
				setError(err.message);
				setSaving(false);
			});
	}

	function onPasskeyRegister(): void {
		setError(null);
		if (codeRequired && setupCode.trim().length === 0) {
			setError(authT("auth.enterSetupCode"));
			return;
		}
		setSaving(true);
		const codeBody: Record<string, string> = codeRequired ? { setup_code: setupCode.trim() } : {};
		let requestedRpId: string | null = null;
		fetch("/api/auth/setup/passkey/register/begin", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(codeBody),
		})
			.then((r) => {
				if (!r.ok)
					return r
						.text()
						.then((txt: string) => Promise.reject(new Error(txt || authT("auth.passkeyRegistrationFailed"))));
				return r.json();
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
				if (r.ok) {
					ensureWsConnected();
					setSaving(false);
					setPasskeyDone(true);
				} else {
					return r.text().then((txt: string) => {
						setError(txt || authT("auth.passkeyRegistrationError"));
						setSaving(false);
					});
				}
			})
			.catch((err: Error & { name?: string }) => {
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
		if (optPwSaving) return;
		setError(null);
		if (optPw.length < 12) {
			setError(authT("auth.passwordMinLength"));
			return;
		}
		if (optPw !== optPwConfirm) {
			setError(authT("auth.passwordsDoNotMatch"));
			return;
		}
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

	const title = authT("auth.secureYourInstance");

	if (loading) return <Loading label={authT("auth.checkingAuth")} />;

	// Setup already complete (passkeys/password configured) — let user proceed.
	if (setupComplete) {
		return (
			<Step title={title}>
				<Notice tone="ok">{authT("auth.authenticationConfigured")}</Notice>
				<StepActions>
					<Button variant="primary" size="lg" onClick={goOn}>
						{authT("auth.next")}
					</Button>
				</StepActions>
			</Step>
		);
	}

	// ── Recovery key display after vault initialization ────
	if (recoveryKey) {
		return (
			<Step title={title}>
				<Notice tone="ok">{authT("auth.passwordSetVaultInitialized")}</Notice>
				<CodeBlock label={authT("auth.recoveryKey")} text={recoveryKey} showLabel wrap data-testid="recovery-key" />
				<Notice tone="warn">{authT("auth.recoveryKeyWarning")}</Notice>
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
			<Step title={title}>
				<Notice tone="ok">{authT("auth.passkeyRegistered")}</Notice>
				<p className="text-body text-ink-muted">{authT("auth.optionalPasswordAfterPasskey")}</p>
				<form onSubmit={onOptionalPassword} className="flex flex-col gap-4">
					<TextField
						id="onboarding-passkey-password"
						type="password"
						name="password"
						autoComplete="new-password"
						label={authT("auth.passwordLabel")}
						value={optPw}
						onInput={setOptPw}
						placeholder={authT("auth.passwordPlaceholder")}
						autofocus
					/>
					<TextField
						id="onboarding-passkey-password-confirm"
						type="password"
						name="confirm_password"
						autoComplete="new-password"
						label={authT("auth.confirmPassword")}
						value={optPwConfirm}
						onInput={setOptPwConfirm}
						placeholder={authT("auth.confirmPasswordPlaceholder")}
					/>
					{error && <ErrorPanel message={error} />}
					<StepActions>
						<Button size="lg" variant="ghost" onClick={goOn}>
							{authT("auth.skip")}
						</Button>
						<Button type="submit" variant="primary" size="lg" busy={optPwSaving}>
							{optPwSaving ? authT("auth.setting") : authT("auth.setPasswordAndContinue")}
						</Button>
					</StepActions>
				</form>
			</Step>
		);
	}

	// ── Method selection ─────────────────────────────────────
	const onSkip = skippable ? onNext : null;
	return (
		<Step
			title={title}
			description={localhostOnly ? authT("auth.chooseHowToSecureWithVault") : authT("auth.chooseHowToSecureRequired")}
		>
			{codeRequired && (
				<TextField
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
					<TextField
						id="onboarding-password"
						type="password"
						name="password"
						autoComplete="new-password"
						label={authT("auth.passwordLabel")}
						required={!localhostOnly}
						value={password}
						onInput={setPassword}
						placeholder={localhostOnly ? authT("auth.optionalOnLocalhost") : authT("auth.passwordPlaceholder")}
						autofocus
					/>
					<TextField
						id="onboarding-password-confirm"
						type="password"
						name="confirm_password"
						autoComplete="new-password"
						label={authT("auth.confirmPassword")}
						required={!localhostOnly}
						value={confirm}
						onInput={setConfirm}
						placeholder={authT("auth.confirmPasswordPlaceholder")}
					/>
					{error && <ErrorPanel message={error} />}
					<StepActions onSkip={onSkip}>
						<Button type="submit" variant="primary" size="lg" busy={saving}>
							{saving
								? authT("auth.settingUp")
								: localhostOnly && !password
									? authT("auth.skip")
									: authT("auth.setPassword")}
						</Button>
					</StepActions>
				</form>
			)}

			{method === null && onSkip && <StepActions onSkip={onSkip} />}
		</Step>
	);
}
