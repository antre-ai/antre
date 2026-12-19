import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { AuthCard } from "./auth-card";
import { APP_NAME } from "./branding";
import { Button } from "./components/ui/Button";
import { TextField } from "./components/ui/Input";
import { Notice } from "./components/ui/Notice";
import { Loading } from "./components/ui/States";
import { focusToRetype } from "./focus-to-retype";
import { formatDuration } from "./format";
import { mountHosts } from "./hosts";
import { init as initI18n, t } from "./i18n";
import { type DeviceView, guessDevice, parseDeviceKind } from "./pairing/api";
import { PairThisDevice } from "./pairing/PairThisDevice";
import * as S from "./state";
import { initTheme } from "./theme";
import type { VaultStatus } from "./types/gon";
import { UnreachableNotice } from "./unreachable-notice";
import * as _wsConnect from "./ws-connect";

// Expose state module for E2E test WS mocking via shims.
window.__antre_state = S;
window.__antre_modules = { ...(window.__antre_modules || {}), "ws-connect": _wsConnect };

// ── Types ────────────────────────────────────────────────────

interface AuthStatus {
	authenticated?: boolean;
	has_passkeys?: boolean;
	has_password?: boolean;
}

interface LoginFailure {
	type: "retry" | "invalid_password" | "error";
	retryAfter?: number;
	message?: string;
}

type LoginMethod = "password" | "passkey";

type StatusCheck = "waiting" | "failed" | "ready";

interface PasswordFormProps {
	password: string;
	setPassword: (v: string) => void;
	onPasswordLogin: (e: Event) => void;
	/** The way in that waits for an answer. */
	pending: LoginMethod | null;
	retrySecondsLeft: number;
	/** What is wrong with the password. */
	passwordError: string | null;
}

interface LoginCardProps extends PasswordFormProps {
	showPassword: boolean;
	showPasskeys: boolean;
	showDivider: boolean;
	onPasskeyLogin: () => void;
	/** Any other failure. */
	error: string | null;
	onPair: () => void;
}

// ── Init ─────────────────────────────────────────────────────

initTheme();
mountHosts();
const i18nReady = initI18n().catch((err: unknown) => {
	console.warn("[i18n] login init failed", err);
});

const gonData = (window as unknown as { __ANTRE__?: Record<string, unknown> }).__ANTRE__ || {};
const vaultLocked = (gonData.vault_status as VaultStatus) === "sealed";

// ── Pairing link parameters ──────────────────────────────────

/** `/login?pair[=CODE]` opens the pairing panel. Shells add `device_name`
 * and `device_kind` so the session is named after them. */
function pairingParams(): { open: boolean; code: string; device: DeviceView } {
	const params = new URLSearchParams(window.location.search);
	const guessed = guessDevice();
	return {
		open: params.has("pair"),
		code: params.get("pair") || "",
		device: {
			name: params.get("device_name") || guessed.name,
			kind: parseDeviceKind(params.get("device_kind")) || guessed.kind,
		},
	};
}

// ── Login failure parser ─────────────────────────────────────

async function parseLoginFailure(response: Response): Promise<LoginFailure> {
	if (response.status === 429) {
		let retryAfter = 0;
		try {
			const data = await response.json();
			if (data && Number.isFinite(data.retry_after_seconds)) {
				retryAfter = Math.max(1, Math.ceil(data.retry_after_seconds));
			}
		} catch {
			// Ignore JSON parse errors and fall back to Retry-After header.
		}
		if (retryAfter <= 0) {
			const retryAfterHeader = Number.parseInt(response.headers.get("Retry-After") || "0", 10);
			if (Number.isFinite(retryAfterHeader) && retryAfterHeader > 0) {
				retryAfter = retryAfterHeader;
			}
		}
		return { type: "retry", retryAfter: Math.max(1, retryAfter) };
	}

	if (response.status === 401) {
		return { type: "invalid_password" };
	}

	const bodyText = await response.text();
	return { type: "error", message: bodyText || t("login:loginFailed") };
}

// ── Passkey helpers ──────────────────────────────────────────

function startPasskeyLogin(
	setError: (v: string | null) => void,
	setPending: (method: LoginMethod | null) => void,
): void {
	setError(null);
	if (/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) || location.hostname.startsWith("[")) {
		setError(t("login:passkeyRequiresDomain", { hostname: location.hostname }));
		return;
	}
	setPending("passkey");
	fetch("/api/auth/passkey/auth/begin", { method: "POST" })
		.then((r) => r.json())
		.then(
			(data: {
				options: PublicKeyCredentialRequestOptions & {
					publicKey: { challenge: string; allowCredentials?: Array<{ id: string }> };
				};
				challenge_id: string;
			}) => {
				const options = data.options;
				(options.publicKey as unknown as { challenge: ArrayBuffer }).challenge = base64ToBuffer(
					options.publicKey.challenge as unknown as string,
				);
				if (options.publicKey.allowCredentials) {
					for (const c of options.publicKey.allowCredentials) {
						(c as unknown as { id: ArrayBuffer }).id = base64ToBuffer(c.id as unknown as string);
					}
				}
				return navigator.credentials
					.get({ publicKey: options.publicKey as unknown as PublicKeyCredentialRequestOptions })
					.then((cred) => ({ cred: cred as PublicKeyCredential, challengeId: data.challenge_id }));
			},
		)
		.then(({ cred, challengeId }) => {
			const assertionResponse = cred.response as AuthenticatorAssertionResponse;
			const body = {
				challenge_id: challengeId,
				credential: {
					id: cred.id,
					rawId: bufferToBase64(cred.rawId),
					type: cred.type,
					response: {
						authenticatorData: bufferToBase64(assertionResponse.authenticatorData),
						clientDataJSON: bufferToBase64(assertionResponse.clientDataJSON),
						signature: bufferToBase64(assertionResponse.signature),
						userHandle: assertionResponse.userHandle ? bufferToBase64(assertionResponse.userHandle) : null,
					},
				},
			};
			return fetch("/api/auth/passkey/auth/finish", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
		})
		.then((r) => {
			if (r.ok) {
				location.href = "/";
			} else {
				return r.text().then((msg: string) => {
					setError(msg || t("login:passkeyAuthFailed"));
					setPending(null);
				});
			}
		})
		.catch((err: Error) => {
			setError(err.message || t("login:passkeyAuthFailed"));
			setPending(null);
		});
}

// ── Login card ───────────────────────────────────────────────

function PasswordForm({
	password,
	setPassword,
	onPasswordLogin,
	pending,
	retrySecondsLeft,
	passwordError,
}: PasswordFormProps): VNode {
	const formRef = useRef<HTMLFormElement>(null);

	// Back on the refused password, which a screen reader then reads with its error.
	useEffect(() => {
		if (passwordError) focusToRetype(formRef.current);
	}, [passwordError]);

	return (
		<form ref={formRef} onSubmit={onPasswordLogin} className="flex flex-col gap-4">
			<TextField
				id="login-password"
				type="password"
				label={t("login:password")}
				autoComplete="current-password"
				value={password}
				onInput={setPassword}
				placeholder={t("login:enterPassword")}
				error={passwordError}
				focusOnMount
			/>
			<Button
				type="submit"
				variant="primary"
				size="lg"
				block
				busy={pending === "password"}
				disabled={pending === "passkey" || retrySecondsLeft > 0}
			>
				{pending === "password"
					? t("login:signingIn")
					: retrySecondsLeft > 0
						? t("login:retryIn", { time: formatDuration(retrySecondsLeft * 1000) })
						: t("login:signIn")}
			</Button>
		</form>
	);
}

function LoginCard({
	showPassword,
	showPasskeys,
	showDivider,
	onPasskeyLogin,
	error,
	onPair,
	...form
}: LoginCardProps): VNode {
	return (
		<AuthCard title={APP_NAME} subtitle={t("login:signInToContinue")}>
			{vaultLocked ? <Notice tone="info">{t("login:vaultLocked")}</Notice> : null}
			{showPassword ? <PasswordForm {...form} /> : null}
			{error ? <Notice tone="error">{error}</Notice> : null}
			{showDivider ? <div className="auth-divider">{t("login:or")}</div> : null}
			{showPasskeys ? (
				<Button
					variant={showPassword ? "neutral" : "primary"}
					size="lg"
					block
					busy={form.pending === "passkey"}
					disabled={form.pending === "password"}
					onClick={onPasskeyLogin}
				>
					{t("login:signInWithPasskey")}
				</Button>
			) : null}
			<Button variant="link" block longLabel="wrap" onClick={onPair}>
				{t("login:pairing.open")}
			</Button>
		</AuthCard>
	);
}

// ── Login form component ─────────────────────────────────────

function LoginApp(): VNode {
	const [password, setPassword] = useState("");
	const [passwordError, setPasswordError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState<LoginMethod | null>(null);
	const [retrySecondsLeft, setRetrySecondsLeft] = useState(0);
	const [hasPasskeys, setHasPasskeys] = useState(false);
	const [hasPassword, setHasPassword] = useState(false);
	const [check, setCheck] = useState<StatusCheck>("waiting");
	const [pairing] = useState(pairingParams);
	const [pairOpen, setPairOpen] = useState(pairing.open);

	function checkStatus(): void {
		setCheck("waiting");
		fetch("/api/auth/status")
			.then((r) => {
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				return r.json();
			})
			.then((data: AuthStatus) => {
				if (data.authenticated) {
					location.href = "/";
					return;
				}
				setHasPasskeys(!!data.has_passkeys);
				setHasPassword(!!data.has_password);
				setCheck("ready");
			})
			.catch((err: unknown) => {
				console.warn("[login] auth status failed", err);
				setCheck("failed");
			});
	}

	useEffect(checkStatus, []);

	useEffect(() => {
		if (retrySecondsLeft <= 0) return undefined;
		const timer = setInterval(() => {
			setRetrySecondsLeft((value) => (value > 1 ? value - 1 : 0));
		}, 1000);
		return () => clearInterval(timer);
	}, [retrySecondsLeft]);

	function onPasswordInput(value: string): void {
		setPassword(value);
		setPasswordError(null);
	}

	function onPasswordLogin(e: Event): void {
		e.preventDefault();
		if (pending || retrySecondsLeft > 0) return;
		setError(null);
		setPasswordError(null);
		setPending("password");
		fetch("/api/auth/login", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ password }),
		})
			.then(async (r) => {
				if (r.ok) {
					location.href = "/";
					return;
				}

				const failure = await parseLoginFailure(r);
				if (failure.type === "retry") {
					setRetrySecondsLeft(failure.retryAfter || 1);
				} else if (failure.type === "invalid_password") {
					setPasswordError(t("login:wrongPassword"));
				} else {
					setError(failure.message || null);
				}
				setPending(null);
			})
			.catch((err: Error) => {
				setError(err.message);
				setPending(null);
			});
	}

	function onPasskeyLogin(): void {
		setPasswordError(null);
		startPasskeyLogin(setError, setPending);
	}

	if (check === "waiting") {
		return (
			<AuthCard>
				<Loading block />
			</AuthCard>
		);
	}

	if (check === "failed") {
		return (
			<AuthCard title={APP_NAME}>
				<UnreachableNotice onRetry={checkStatus} />
			</AuthCard>
		);
	}

	if (pairOpen) {
		return (
			<PairThisDevice initialCode={pairing.code} initialDevice={pairing.device} onBack={() => setPairOpen(false)} />
		);
	}

	const showPassword = hasPassword || !hasPasskeys;

	return (
		<LoginCard
			showPassword={showPassword}
			showPasskeys={hasPasskeys}
			showDivider={showPassword && hasPasskeys}
			password={password}
			setPassword={onPasswordInput}
			onPasswordLogin={onPasswordLogin}
			onPasskeyLogin={onPasskeyLogin}
			pending={pending}
			retrySecondsLeft={retrySecondsLeft}
			passwordError={passwordError}
			error={retrySecondsLeft > 0 ? t("login:tooManyAttempts") : error}
			onPair={() => setPairOpen(true)}
		/>
	);
}

// ── Base64url helpers for WebAuthn ───────────────────────────

function base64ToBuffer(b64: string): ArrayBuffer {
	let str = b64.replace(/-/g, "+").replace(/_/g, "/");
	while (str.length % 4) str += "=";
	const bin = atob(str);
	const buf = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
	return buf.buffer;
}

function bufferToBase64(buf: ArrayBuffer): string {
	const bytes = new Uint8Array(buf);
	let str = "";
	for (const b of bytes) str += String.fromCharCode(b);
	return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ── Mount ────────────────────────────────────────────────────

const root = document.getElementById("loginRoot");
if (root) {
	i18nReady.finally(() => {
		render(<LoginApp />, root);
	});
}
