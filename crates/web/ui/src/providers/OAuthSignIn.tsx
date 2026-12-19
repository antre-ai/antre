// Signs in to a provider in another tab, with a callback to paste or a code to type when needed.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Button } from "../components/ui/Button";
import { ExternalLink } from "../components/ui/ExternalLink";
import { TextField } from "../components/ui/Input";
import { Notice } from "../components/ui/Notice";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { completeProviderOAuth, startProviderOAuth } from "../provider-oauth";
import { LoginCode } from "./LoginCode";
import { showModelChoice } from "./ModelChoice";
import { showOutcome } from "./outcome";
import { refusalText } from "./refusal";
import { isShown, type SetupStep, showStep } from "./setup";
import { errorText, refreshProviderViews } from "./shared";
import type { ModelEntry, ProviderInfo } from "./types";

const POLL_MS = 2000;
const POLL_ATTEMPTS = 60;

type SignInPhase =
	| { kind: "idle" }
	| { kind: "starting" }
	/** The page of the provider is open in another tab. */
	| { kind: "browser"; url: string }
	| { kind: "device"; url: string; code: string }
	/** `already`: with credentials that were imported. */
	| { kind: "connected"; already: boolean };

interface SignIn {
	provider: ProviderInfo;
	phase: Signal<SignInPhase>;
	callback: Signal<string>;
	submitting: Signal<boolean>;
	error: Signal<string>;
}

function SignInText({ signIn }: { signIn: SignIn }): VNode {
	const provider = signIn.provider.displayName;
	const phase = signIn.phase.value;
	switch (phase.kind) {
		case "browser":
			return (
				<p className="text-body text-ink">
					{t("providers:oauthFinishInBrowser", { provider })}{" "}
					<ExternalLink href={phase.url}>{t("providers:accounts.loginOpen")}</ExternalLink>
				</p>
			);
		case "device":
			return (
				<div className="flex flex-col gap-2">
					<p className="text-body text-ink">
						{t("providers:validation.goTo")} <ExternalLink href={phase.url}>{phase.url}</ExternalLink>{" "}
						{t("providers:validation.enterCode")}
					</p>
					<LoginCode code={phase.code} />
				</div>
			);
		case "connected":
			return (
				<p className="text-body text-ink">
					{t(phase.already ? "providers:oauthAlreadyConnected" : "providers:oauthConnectedSuccessfully", { provider })}
				</p>
			);
		default:
			return <p className="text-body text-ink">{t("providers:oauthAuthenticateWith", { provider })}</p>;
	}
}

function SignInFields({ signIn }: { signIn: SignIn }): VNode {
	const { phase, callback, submitting, error } = signIn;
	return (
		<>
			<SignInText signIn={signIn} />
			{phase.value.kind === "browser" ? (
				<div className="flex flex-col items-start gap-3">
					<TextField
						className="w-full"
						mono
						label={t("providers:accounts.loginCallback")}
						hint={t("providers:accounts.loginCallbackHint")}
						placeholder="http://localhost:1455/auth/callback?code=...&state=..."
						value={callback.value}
						onInput={(value) => {
							callback.value = value;
						}}
					/>
					<Button type="submit" busy={submitting.value}>
						{submitting.value ? t("onboarding:provider.submitting") : t("providers:accounts.loginCallbackSubmit")}
					</Button>
				</div>
			) : null}
			{error.value ? <Notice tone="error">{error.value}</Notice> : null}
		</>
	);
}

function connectLabel(phase: SignInPhase): string {
	switch (phase.kind) {
		case "starting":
			return t("channels:whatsapp.starting");
		case "browser":
		case "device":
			return t("providers:oauthWaitingForAuth");
		case "connected":
			return t("common:status.connected");
		default:
			return t("providers:modal.connect");
	}
}

async function modelsOf(provider: ProviderInfo): Promise<ModelEntry[]> {
	const res = await sendRpc<ModelEntry[]>("models.list", {});
	const needle = provider.name.replace(/-/g, "").toLowerCase();
	return ((res?.ok && res.payload) || [])
		.filter((entry) => entry.provider?.toLowerCase().replace(/-/g, "").includes(needle))
		.map((entry) => ({ ...entry, displayName: entry.displayName || entry.id }));
}

export function showOAuthSignIn(provider: ProviderInfo, onBack: () => void): void {
	const signIn: SignIn = {
		provider,
		phase: signal({ kind: "idle" }),
		callback: signal(""),
		submitting: signal(false),
		error: signal(""),
	};
	let timer: ReturnType<typeof setInterval> | undefined;
	const stopPolling = (): void => clearInterval(timer);

	/** The callback that was pasted and the polling can both say so. */
	async function finish(already = false): Promise<void> {
		if (signIn.phase.value.kind === "connected") return;
		signIn.phase.value = { kind: "connected", already };
		signIn.error.value = "";
		stopPolling();
		const models = await modelsOf(provider);
		if (models.length === 0) refreshProviderViews();
		if (!isShown(step)) return;
		if (models.length > 0) showModelChoice({ provider, models, credentials: null, onBack });
		else {
			showOutcome({
				title: provider.displayName,
				message: t("providers:oauthConnectedSuccessfully", { provider: provider.displayName }),
			});
		}
	}

	function giveUp(reason: string): void {
		stopPolling();
		signIn.phase.value = { kind: "idle" };
		signIn.error.value = reason;
	}

	function poll(): void {
		let attempts = 0;
		stopPolling();
		timer = setInterval(() => {
			attempts++;
			if (attempts > POLL_ATTEMPTS) {
				giveUp(t("providers:oauthTimedOut"));
				return;
			}
			void sendRpc<{ authenticated?: boolean }>("providers.oauth.status", { provider: provider.name }).then((res) => {
				if (res?.ok && res.payload?.authenticated && isShown(step)) void finish();
			});
		}, POLL_MS);
	}

	async function connect(): Promise<void> {
		if (signIn.phase.value.kind !== "idle") return;
		signIn.error.value = "";
		signIn.phase.value = { kind: "starting" };
		const result = await startProviderOAuth(provider.name);
		if (!isShown(step)) return;
		switch (result.status) {
			case "already":
				void finish(true);
				return;
			case "browser":
				window.open(result.authUrl, "_blank");
				signIn.phase.value = { kind: "browser", url: result.authUrl || "" };
				poll();
				return;
			case "device":
				signIn.phase.value = { kind: "device", url: result.verificationUrl || "", code: result.userCode || "" };
				poll();
				return;
			default:
				giveUp(result.error || t("providers:failedToStartOAuth"));
		}
	}

	async function submitCallback(): Promise<void> {
		const callback = signIn.callback.value.trim();
		if (signIn.submitting.value) return;
		if (!callback) {
			signIn.error.value = t("onboarding:provider.pasteCallback");
			return;
		}
		signIn.submitting.value = true;
		signIn.error.value = "";
		try {
			const res = await completeProviderOAuth(provider.name, callback);
			if (res?.ok) void finish();
			else signIn.error.value = refusalText(res, "providers:modal.oauthCallbackFailed");
		} catch (error) {
			signIn.error.value = errorText(error, "providers:modal.oauthCallbackFailed");
		} finally {
			signIn.submitting.value = false;
		}
	}

	const step: SetupStep = {
		title: () => provider.displayName,
		content: () => <SignInFields signIn={signIn} />,
		action: () => {
			const phase = signIn.phase.value;
			// Enter in the field sends the callback, not a second sign-in.
			const type = phase.kind === "browser" ? "button" : "submit";
			return (
				<Button type={type} variant="primary" busy={phase.kind !== "idle"}>
					{connectLabel(phase)}
				</Button>
			);
		},
		onSubmit: () => void (signIn.phase.value.kind === "browser" ? submitCallback() : connect()),
		onBack,
		onLeave: stopPolling,
	};
	showStep(step);
}
