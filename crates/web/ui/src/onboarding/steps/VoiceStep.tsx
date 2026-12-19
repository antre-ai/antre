// ── Voice step (TTS/STT configuration) ───────────────────────

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Badge, StatusDot } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { Loading } from "../../components/ui/States";
import { get as getGon } from "../../gon";
import { t } from "../../i18n";
import { agentDisplayName } from "../../identity-utils";
import { takeLostFocus } from "../../next-focus";
import { activeSessionKey } from "../../state";
import { fetchPhrase } from "../../tts-phrases";
import { voiceProviderDescription, voiceProviderHint } from "../../voice-provider-text";
import {
	decodeBase64Safe,
	fetchVoiceProviders,
	saveVoiceKey,
	saveVoiceSettings,
	testTts,
	toggleVoiceProvider,
	transcribeAudio,
	VOICE_COUNTERPART_IDS,
} from "../../voice-utils";
import { ErrorPanel, ensureWsConnected, Step, StepActions } from "../shared";
import type { IdentityInfo } from "../types";

// ── Types ───────────────────────────────────────────────────

interface VoiceProvider {
	id: string;
	name: string;
	category: string;
	available: boolean;
	enabled: boolean;
	keySource?: string;
	keyUrl?: string;
	keyUrlLabel?: string;
	keyPlaceholder?: string;
	capabilities?: { baseUrl?: boolean };
	settings?: { baseUrl?: string };
	[key: string]: unknown;
}

interface VoiceProviders {
	tts: VoiceProvider[];
	stt: VoiceProvider[];
}

interface VoiceTesting {
	id: string;
	type: string;
	phase: string;
}

interface VoiceTestResult {
	success?: boolean;
	text?: string | null;
	error?: string | null;
}

// ── OnboardingVoiceRow ──────────────────────────────────────

interface OnboardingVoiceRowProps {
	provider: VoiceProvider;
	type: string;
	configuring: string | null;
	apiKey: string;
	setApiKey: (v: string) => void;
	baseUrl: string;
	setBaseUrl: (v: string) => void;
	saving: boolean;
	error: string | null;
	onSaveKey: (e: Event) => void;
	onStartConfigure: (id: string) => void;
	onCancelConfigure: () => void;
	onTest: () => void;
	voiceTesting: VoiceTesting | null;
	voiceTestResult: VoiceTestResult | null;
}

function OnboardingVoiceRow({
	provider,
	type,
	configuring,
	apiKey,
	setApiKey,
	baseUrl,
	setBaseUrl,
	saving,
	error,
	onSaveKey,
	onStartConfigure,
	onCancelConfigure,
	onTest,
	voiceTesting,
	voiceTestResult,
}: OnboardingVoiceRowProps): VNode {
	const isConfiguring = configuring === provider.id;
	const formRef = useRef<HTMLFormElement>(null);
	const configureRef = useRef<HTMLButtonElement>(null);
	const wasConfiguring = useRef(false);

	useLayoutEffect(() => {
		if (isConfiguring) formRef.current?.querySelector("input")?.focus();
		else if (wasConfiguring.current) takeLostFocus(configureRef.current);
		wasConfiguring.current = isConfiguring;
	}, [isConfiguring]);

	const supportsBaseUrl = provider.capabilities?.baseUrl === true;
	const keySourceLabel =
		provider.keySource === "env"
			? t("onboarding:voice.fromEnv")
			: provider.keySource === "llm_provider"
				? t("onboarding:voice.fromLlmProvider")
				: "";

	// Test button state
	const testState = voiceTesting?.id === provider.id && voiceTesting?.type === type ? voiceTesting : null;
	const showTestBtn = provider.available;
	let testBtnText = t("common:actions.test");
	let testBtnDisabled = false;
	if (testState) {
		if (testState.phase === "recording") {
			testBtnText = t("onboarding:voice.stop");
		} else {
			testBtnText = t("common:status.testing");
			testBtnDisabled = true;
		}
	}

	const description = voiceProviderDescription(provider.id);
	const keyLink = provider.keyUrl ? (
		<ExternalLink href={provider.keyUrl}>{provider.keyUrlLabel || provider.keyUrl}</ExternalLink>
	) : null;
	const hasBody =
		testState?.phase === "recording" ||
		testState?.phase === "transcribing" ||
		(testState?.phase === "testing" && type === "tts") ||
		isConfiguring;

	let testSuccess: ComponentChildren = null;
	if (voiceTestResult?.text) {
		testSuccess = t("onboarding:voice.transcribed", { text: voiceTestResult.text });
	} else if (voiceTestResult?.success) {
		testSuccess = t("onboarding:voice.audioPlayedSuccessfully");
	}

	return (
		<ListRow
			title={<span>{provider.name}</span>}
			badges={
				<>
					{provider.available ? (
						<Badge tone="ok">{t("common:status.configured")}</Badge>
					) : (
						<Badge tone="warn">{t("onboarding:voice.needsKey")}</Badge>
					)}
					{keySourceLabel ? <span className="text-caption text-ink-muted">{keySourceLabel}</span> : null}
				</>
			}
			meta={
				<>
					{description}
					{description && !isConfiguring && keyLink ? (
						<>
							{" "}
							{t("onboarding:voice.getKeyAtLabel")} {keyLink}
						</>
					) : null}
					{/* In the row from the start: a status that comes with its text is not announced. */}
					<FormMessage className="mt-1" error={voiceTestResult?.error} success={testSuccess} />
				</>
			}
			actions={
				<>
					{isConfiguring ? null : (
						<Button ref={configureRef} size="sm" onClick={() => onStartConfigure(provider.id)}>
							{t("common:actions.configure")}
						</Button>
					)}
					{showTestBtn ? (
						<Button
							size="sm"
							onClick={onTest}
							busy={testBtnDisabled}
							disabled={voiceTesting !== null && !testState}
							title={type === "tts" ? t("onboarding:voice.testVoiceOutput") : t("onboarding:voice.testVoiceInput")}
						>
							{testBtnText}
						</Button>
					) : null}
				</>
			}
		>
			{hasBody ? (
				<div className="flex flex-col gap-4">
					{testState?.phase === "recording" ? (
						<div className="flex items-center gap-2 text-small text-state-error">
							<span className="inline-flex motion-safe:animate-pulse">
								<StatusDot tone="error" />
							</span>
							{t("onboarding:voice.speakNow")}
						</div>
					) : null}
					{testState?.phase === "transcribing" ? <Loading label={t("onboarding:voice.transcribing")} /> : null}
					{testState?.phase === "testing" && type === "tts" ? (
						<Loading label={t("onboarding:voice.playingAudio")} />
					) : null}
					{isConfiguring ? (
						<form ref={formRef} onSubmit={onSaveKey} className="flex flex-col gap-4">
							<TextField
								type="password"
								mono
								label={t("onboarding:voice.apiKeyLabel")}
								value={apiKey}
								onInput={setApiKey}
								placeholder={provider.keyPlaceholder || t("onboarding:voice.apiKeyPlaceholder")}
								hint={
									keyLink ? (
										<>
											{t("onboarding:voice.getKeyAtLabel")} {keyLink}
										</>
									) : null
								}
							/>
							{supportsBaseUrl ? (
								<TextField
									mono
									label={t("onboarding:voice.baseUrl")}
									hint={t("onboarding:voice.baseUrlHint")}
									data-field="baseUrl"
									value={baseUrl}
									onInput={setBaseUrl}
									placeholder="http://localhost:8000/v1"
								/>
							) : null}
							{voiceProviderHint(provider.id) ? (
								<p className="text-small text-ink-muted">{voiceProviderHint(provider.id)}</p>
							) : null}
							{error ? <ErrorPanel message={error} /> : null}
							<Actions>
								<Button size="sm" onClick={onCancelConfigure}>
									{t("common:actions.cancel")}
								</Button>
								<Button type="submit" variant="primary" size="sm" busy={saving}>
									{saving ? t("common:actions.saving") : t("common:actions.save")}
								</Button>
							</Actions>
						</form>
					) : null}
				</div>
			) : null}
		</ListRow>
	);
}

// ── VoiceStep ───────────────────────────────────────────────

export function VoiceStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }): VNode {
	const [loading, setLoading] = useState(true);
	const [allProviders, setAllProviders] = useState<VoiceProviders>({ tts: [], stt: [] });
	const [configuring, setConfiguring] = useState<string | null>(null);
	const [apiKey, setApiKey] = useState("");
	const [baseUrl, setBaseUrl] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [voiceTesting, setVoiceTesting] = useState<VoiceTesting | null>(null);
	const [voiceTestResults, setVoiceTestResults] = useState<Record<string, VoiceTestResult>>({});
	const recorderRef = useRef<MediaRecorder | null>(null);
	const leftRef = useRef(false);
	const [enableSaving, setEnableSaving] = useState(false);

	/** False when the server has no voice, or did not answer. */
	function fetchProviders(): Promise<boolean> {
		return fetchVoiceProviders<VoiceProviders>().then((res) => {
			if (res.ok) setAllProviders(res.payload || { tts: [], stt: [] });
			return res.ok;
		});
	}

	useEffect(() => {
		let cancelled = false;
		ensureWsConnected();
		fetchProviders().then((hasVoice) => {
			if (cancelled) return;
			if (hasVoice) setLoading(false);
			else onNext();
		});
		return () => {
			cancelled = true;
		};
	}, []);

	// The microphone must not stay open behind the next steps.
	useEffect(() => {
		return () => {
			leftRef.current = true;
			stopRecording();
		};
	}, []);

	// Cloud providers only (filter out local for onboarding)
	const cloudStt = allProviders.stt.filter((p) => p.category === "cloud");
	const cloudTts = allProviders.tts.filter((p) => p.category === "cloud");

	// Auto-detected: available via LLM provider key, not yet enabled.
	const autoDetected = [...allProviders.stt, ...allProviders.tts].filter(
		(p) => p.available && p.keySource === "llm_provider" && !p.enabled && p.category === "cloud",
	);
	const hasAutoDetected = autoDetected.length > 0;

	function enableAutoDetected(): void {
		setEnableSaving(true);
		setError(null);
		const firstStt = allProviders.stt.find((p) => p.available && p.keySource === "llm_provider" && !p.enabled);
		const firstTts = allProviders.tts.find((p) => p.available && p.keySource === "llm_provider" && !p.enabled);
		const toggles: Promise<unknown>[] = [];
		if (firstStt) toggles.push(toggleVoiceProvider(firstStt.id, true, "stt"));
		if (firstTts) toggles.push(toggleVoiceProvider(firstTts.id, true, "tts"));
		if (toggles.length === 0) {
			setEnableSaving(false);
			return;
		}
		Promise.all(toggles).then((results) => {
			setEnableSaving(false);
			const failed = (results as Array<{ ok?: boolean; error?: { message?: string } }>).find((r) => !r?.ok);
			if (failed) {
				setError(failed?.error?.message || t("common:errors.voiceProviderFailed"));
				return;
			}
			fetchProviders();
		});
	}

	function onStartConfigure(providerId: string): void {
		const provider = [...allProviders.stt, ...allProviders.tts].find((candidate) => candidate.id === providerId);
		setConfiguring(providerId);
		setApiKey("");
		setBaseUrl(provider?.settings?.baseUrl || "");
		setError(null);
	}

	function onCancelConfigure(): void {
		setConfiguring(null);
		setApiKey("");
		setBaseUrl("");
		setError(null);
	}

	function onSaveKey(e: Event): void {
		e.preventDefault();
		if (saving) return;
		const provider = [...allProviders.stt, ...allProviders.tts].find((candidate) => candidate.id === configuring);
		const trimmedApiKey = apiKey.trim();
		const trimmedBaseUrl = baseUrl.trim();
		const hadBaseUrl = typeof provider?.settings?.baseUrl === "string" && provider.settings.baseUrl.trim().length > 0;
		const shouldSaveBaseUrl = provider?.capabilities?.baseUrl === true && (trimmedBaseUrl.length > 0 || hadBaseUrl);
		if (!(trimmedApiKey || shouldSaveBaseUrl)) {
			setError(t("onboarding:voice.keyOrBaseUrlRequired"));
			return;
		}
		setError(null);
		setSaving(true);
		const providerId = configuring as string;
		const req = trimmedApiKey
			? saveVoiceKey(providerId, trimmedApiKey, {
					baseUrl: shouldSaveBaseUrl ? trimmedBaseUrl : undefined,
				})
			: saveVoiceSettings(providerId, shouldSaveBaseUrl ? { baseUrl: trimmedBaseUrl } : undefined);
		(req as Promise<{ ok?: boolean; error?: { message?: string } }>).then(async (res) => {
			if (res?.ok) {
				// Auto-enable in onboarding: toggle on for each type this provider appears in.
				const counterId = VOICE_COUNTERPART_IDS[providerId];
				const toggles: Promise<unknown>[] = [];
				const sttMatch =
					allProviders.stt.find((p) => p.id === providerId) ||
					(counterId && allProviders.stt.find((p) => p.id === counterId));
				const ttsMatch =
					allProviders.tts.find((p) => p.id === providerId) ||
					(counterId && allProviders.tts.find((p) => p.id === counterId));
				if (sttMatch) {
					toggles.push(toggleVoiceProvider(sttMatch.id, true, "stt"));
				}
				if (ttsMatch) {
					toggles.push(toggleVoiceProvider(ttsMatch.id, true, "tts"));
				}
				await Promise.all(toggles);
				setSaving(false);
				setConfiguring(null);
				setApiKey("");
				setBaseUrl("");
				fetchProviders();
			} else {
				setSaving(false);
				setError(res?.error?.message || t("common:errors.saveFailed"));
			}
		});
	}

	function stopRecording(): void {
		if (recorderRef.current?.state === "recording") recorderRef.current.stop();
	}

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: test function handles TTS playback and STT mic recording flows
	async function testVoiceProvider(providerId: string, type: string): Promise<void> {
		// If already recording for this provider, stop it
		if (voiceTesting?.id === providerId && voiceTesting?.type === "stt" && voiceTesting?.phase === "recording") {
			stopRecording();
			return;
		}

		setError(null);
		setVoiceTestResults(({ [providerId]: _previous, ...others }) => others);
		setVoiceTesting({ id: providerId, type, phase: "testing" });

		// Auto-enable the provider if it's available but not yet enabled
		const prov = (type === "stt" ? allProviders.stt : allProviders.tts).find((p) => p.id === providerId);
		if (prov?.available && !prov?.enabled) {
			const toggleRes = (await toggleVoiceProvider(providerId, true, type)) as {
				ok?: boolean;
				error?: { message?: string };
			};
			if (!toggleRes?.ok) {
				setVoiceTestResults((prev) => ({
					...prev,
					[providerId]: {
						success: false,
						error: toggleRes?.error?.message || t("common:errors.enableProviderFailed"),
					},
				}));
				setVoiceTesting(null);
				return;
			}
			// ElevenLabs/Google share API keys - enable the counterpart too.
			const counterType = type === "stt" ? "tts" : "stt";
			const counterList = type === "stt" ? allProviders.tts : allProviders.stt;
			const counterId = VOICE_COUNTERPART_IDS[providerId] || providerId;
			const counterProv = counterList.find((p) => p.id === counterId);
			if (counterProv?.available && !counterProv?.enabled) {
				await toggleVoiceProvider(counterId, true, counterType);
			}
			// Refresh provider list in background
			fetchProviders();
		}

		if (type === "tts") {
			try {
				const identity = getGon("identity") as IdentityInfo | null;
				const user = identity?.user_name || "friend";
				const bot = agentDisplayName(identity?.name);
				const ttsText = await fetchPhrase("onboarding", user, bot);
				const res = (await testTts(ttsText, providerId)) as {
					ok?: boolean;
					payload?: { audio?: string; mimeType?: string; content_type?: string; format?: string };
					error?: { message?: string };
				};
				if (leftRef.current) return;
				if (res?.ok && res.payload?.audio) {
					const bytes = decodeBase64Safe(res.payload.audio);
					const audioMime = res.payload.mimeType || res.payload.content_type || "audio/mpeg";
					const blob = new Blob([bytes.buffer as ArrayBuffer], { type: audioMime });
					const url = URL.createObjectURL(blob);
					const audio = new Audio(url);
					audio.onerror = (e) => {
						console.error("[TTS] audio element error:", audio.error?.message || e);
						URL.revokeObjectURL(url);
					};
					audio.onended = () => URL.revokeObjectURL(url);
					audio.play().catch((e) => console.error("[TTS] play() failed:", e));
					setVoiceTestResults((prev) => ({
						...prev,
						[providerId]: { success: true, error: null },
					}));
				} else {
					setVoiceTestResults((prev) => ({
						...prev,
						[providerId]: {
							success: false,
							error: res?.error?.message || t("onboarding:voice.ttsTestFailed"),
						},
					}));
				}
			} catch (err) {
				setVoiceTestResults((prev) => ({
					...prev,
					[providerId]: {
						success: false,
						error: (err as Error).message || t("onboarding:voice.ttsTestFailed"),
					},
				}));
			}
			setVoiceTesting(null);
		} else {
			// STT: record then transcribe
			try {
				const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
				if (leftRef.current) {
					for (const track of stream.getTracks()) track.stop();
					return;
				}
				const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
					? "audio/webm;codecs=opus"
					: "audio/webm";
				const mediaRecorder = new MediaRecorder(stream, { mimeType });
				const audioChunks: Blob[] = [];

				mediaRecorder.ondataavailable = (e) => {
					if (e.data.size > 0) audioChunks.push(e.data);
				};

				mediaRecorder.start();
				recorderRef.current = mediaRecorder;
				setVoiceTesting({ id: providerId, type, phase: "recording" });

				mediaRecorder.onstop = async () => {
					for (const track of stream.getTracks()) track.stop();
					if (leftRef.current) return;
					setVoiceTesting({ id: providerId, type, phase: "transcribing" });

					const audioBlob = new Blob(audioChunks, {
						type: mediaRecorder.mimeType || mimeType,
					});

					try {
						const resp = await transcribeAudio(activeSessionKey, providerId, audioBlob);
						if (resp.ok) {
							const sttRes = (await resp.json()) as {
								ok?: boolean;
								transcription?: { text?: string };
								transcriptionError?: string;
								error?: string;
							};

							if (sttRes.ok && typeof sttRes.transcription?.text === "string") {
								const transcriptText = sttRes.transcription.text.trim();
								setVoiceTestResults((prev) => ({
									...prev,
									[providerId]: {
										text: transcriptText || null,
										error: transcriptText ? null : t("settings:voice.noSpeech"),
									},
								}));
							} else {
								setVoiceTestResults((prev) => ({
									...prev,
									[providerId]: {
										text: null,
										error: sttRes.transcriptionError || sttRes.error || t("onboarding:voice.sttTestFailed"),
									},
								}));
							}
						} else {
							const errBody = await resp.text();
							console.error("[STT] upload failed: status=%d body=%s", resp.status, errBody);
							let errMsg = t("onboarding:voice.sttTestFailed");
							try {
								errMsg = (JSON.parse(errBody) as { error?: string })?.error || errMsg;
							} catch (_e) {
								// not JSON
							}
							setVoiceTestResults((prev) => ({
								...prev,
								[providerId]: {
									text: null,
									error: `${errMsg} (HTTP ${resp.status})`,
								},
							}));
						}
					} catch (fetchErr) {
						setVoiceTestResults((prev) => ({
							...prev,
							[providerId]: {
								text: null,
								error: (fetchErr as Error).message || t("onboarding:voice.sttTestFailed"),
							},
						}));
					}
					setVoiceTesting(null);
				};
			} catch (err) {
				const domErr = err as DOMException;
				if (domErr.name === "NotAllowedError") {
					setError(t("onboarding:voice.micDenied"));
				} else if (domErr.name === "NotFoundError") {
					setError(t("onboarding:voice.noMicFound"));
				} else {
					setError(domErr.message || t("onboarding:voice.sttTestFailed"));
				}
				setVoiceTesting(null);
			}
		}
	}

	// ── Render ────────────────────────────────────────────────

	if (loading) return <Loading block label={t("onboarding:voice.checkingProviders")} />;

	function rows(title: string, type: "stt" | "tts", providers: VoiceProvider[]): VNode | null {
		if (providers.length === 0) return null;
		return (
			<Section title={title}>
				<List label={title}>
					{providers.map((prov) => (
						<OnboardingVoiceRow
							key={prov.id}
							provider={prov}
							type={type}
							configuring={configuring}
							apiKey={apiKey}
							setApiKey={setApiKey}
							baseUrl={baseUrl}
							setBaseUrl={setBaseUrl}
							saving={saving}
							error={configuring === prov.id ? error : null}
							onSaveKey={onSaveKey}
							onStartConfigure={onStartConfigure}
							onCancelConfigure={onCancelConfigure}
							onTest={() => testVoiceProvider(prov.id, type)}
							voiceTesting={voiceTesting}
							voiceTestResult={voiceTestResults[prov.id] || null}
						/>
					))}
				</List>
			</Section>
		);
	}

	return (
		<Step title={t("onboarding:voice.title")} description={t("onboarding:voice.description")}>
			{hasAutoDetected ? (
				<Notice
					tone="neutral"
					title={t("onboarding:voice.autoDetected")}
					actions={
						<Button size="sm" busy={enableSaving} onClick={enableAutoDetected}>
							{enableSaving ? t("onboarding:voice.enabling") : t("onboarding:voice.enableVoice")}
						</Button>
					}
				>
					<span className="flex flex-wrap gap-2">
						{autoDetected.map((p) => (
							<Badge key={p.id} tone="ok">
								{p.name}
							</Badge>
						))}
					</span>
				</Notice>
			) : null}

			{rows(t("onboarding:voice.speechToText"), "stt", cloudStt)}
			{rows(t("onboarding:voice.textToSpeech"), "tts", cloudTts)}

			{error && !configuring ? <ErrorPanel message={error} /> : null}
			<StepActions onBack={onBack} onSkip={onNext}>
				<Button variant={configuring ? "neutral" : "primary"} size="lg" onClick={onNext}>
					{t("common:actions.continue")}
				</Button>
			</StepActions>
		</Step>
	);
}
