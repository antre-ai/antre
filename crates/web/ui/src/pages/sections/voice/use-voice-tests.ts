import { useEffect, useRef, useState } from "preact/hooks";
import * as gon from "../../../gon";
import { t } from "../../../i18n";
import { agentDisplayName } from "../../../identity-utils";
import { reasonOf, responseReason, withReason } from "../../../refusal";
import * as S from "../../../state";
import { fetchPhrase } from "../../../tts-phrases";
import { decodeBase64Safe, testTts, transcribeAudio } from "../../../voice-utils";
import type { RpcResponse } from "../_shared";
import type { VoiceDirection, VoiceTesting, VoiceTestResult } from "./types";

interface TranscriptionResponse {
	ok?: boolean;
	transcription?: { text?: string };
	transcriptionError?: string;
	error?: string;
}

interface SpeechPayload {
	audio?: string;
	mimeType?: string;
	content_type?: string;
}

function micErrorText(err: { name?: string; message?: string }): string {
	if (err.name === "OverconstrainedError" || (err.message && /constraint/i.test(err.message))) {
		return t("settings:voice.noCompatibleMic");
	}
	if (err.name === "NotAllowedError") return t("settings:voice.micDenied");
	if (err.name === "NotFoundError") return t("settings:voice.noMicFound");
	if (err.name === "NotReadableError") return t("settings:voice.micBusy");
	return err.message || t("settings:voice.sttTestFailed");
}

/** Where a voice is tested: it says something else the first time. */
type VoiceTestPlace = "settings" | "onboarding";

/** A sentence to read aloud, with the names of the user and of the assistant. */
export function testPhrase(assistantName?: string, place: VoiceTestPlace = "settings"): Promise<string> {
	const identity = gon.get("identity") as { user_name?: string; name?: string } | undefined;
	return fetchPhrase(place, identity?.user_name || "friend", assistantName || agentDisplayName(identity?.name));
}

function closeMicrophone(stream: MediaStream): void {
	for (const track of stream.getTracks()) track.stop();
}

/** Plays the answer of a speech call. Resolves once the sound has started, and fails with the reason otherwise. */
export async function playSpeech(res: RpcResponse, onEnded?: () => void): Promise<void> {
	if (!res?.ok) throw new Error(withReason(t("settings:voice.ttsTestFailed"), res?.error));
	const payload = res.payload as SpeechPayload | undefined;
	if (!payload?.audio) throw new Error(t("settings:voice.noSound"));
	const bytes = decodeBase64Safe(payload.audio);
	const type = payload.mimeType || payload.content_type || "audio/mpeg";
	const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
	const audio = new Audio(url);
	const end = (): void => {
		URL.revokeObjectURL(url);
		onEnded?.();
	};
	audio.onended = end;
	try {
		await audio.play();
	} catch (err) {
		URL.revokeObjectURL(url);
		const blocked = (err as Error).name === "NotAllowedError";
		throw new Error(t(blocked ? "settings:voice.playBlocked" : "settings:voice.playFailed"));
	}
	audio.onerror = end;
}

async function speak(providerId: string, place: VoiceTestPlace): Promise<VoiceTestResult> {
	try {
		await playSpeech((await testTts(await testPhrase(undefined, place), providerId)) as RpcResponse);
		return { success: true, error: null };
	} catch (err) {
		return { success: false, error: reasonOf(err) };
	}
}

async function transcribe(providerId: string, audio: Blob): Promise<VoiceTestResult> {
	try {
		const resp = await transcribeAudio(S.activeSessionKey, providerId, audio);
		if (!resp.ok) return { text: null, error: await responseReason(resp, t("settings:voice.sttTestFailed")) };
		const result = (await resp.json()) as TranscriptionResponse;
		if (!(result.ok && typeof result.transcription?.text === "string")) {
			return { text: null, error: result.transcriptionError || result.error || t("settings:voice.sttTestFailed") };
		}
		const text = result.transcription.text.trim();
		return { text: text || null, error: text ? null : t("settings:voice.noSpeech") };
	} catch (err) {
		return { text: null, error: reasonOf(err) };
	}
}

export interface VoiceTests {
	testing: VoiceTesting | null;
	results: Record<string, VoiceTestResult>;
	/** Starts the test of a provider, after `prepare`, which says why it cannot; while it records, ends the recording. */
	run: (providerId: string, type: VoiceDirection, prepare?: () => Promise<string | null>) => void;
}

export function useVoiceTests(place: VoiceTestPlace = "settings"): VoiceTests {
	const [testing, setTesting] = useState<VoiceTesting | null>(null);
	const [results, setResults] = useState<Record<string, VoiceTestResult>>({});
	const recorder = useRef<MediaRecorder | null>(null);
	/** The test on screen: an older one that ends later must not touch it. */
	const lastRun = useRef(0);

	/** Gives up the recording under way: without this the microphone stays open. */
	function dropRecording(): void {
		const running = recorder.current;
		if (!running) return;
		recorder.current = null;
		running.onstop = null;
		if (running.state !== "inactive") running.stop();
		closeMicrophone(running.stream);
	}

	useEffect(
		() => () => {
			lastRun.current += 1;
			dropRecording();
		},
		[],
	);

	function finish(thisRun: number, providerId: string, result: VoiceTestResult): void {
		setResults((previous) => ({ ...previous, [providerId]: result }));
		if (thisRun === lastRun.current) setTesting(null);
	}

	async function record(thisRun: number, providerId: string): Promise<void> {
		const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
		if (thisRun !== lastRun.current) {
			closeMicrophone(stream);
			return;
		}
		const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
		const started = new MediaRecorder(stream, { mimeType });
		const chunks: Blob[] = [];
		started.ondataavailable = (e: BlobEvent) => {
			if (e.data.size > 0) chunks.push(e.data);
		};
		started.onstop = async () => {
			recorder.current = null;
			closeMicrophone(stream);
			setTesting({ id: providerId, type: "stt", phase: "transcribing" });
			finish(
				thisRun,
				providerId,
				await transcribe(providerId, new Blob(chunks, { type: started.mimeType || mimeType })),
			);
		};
		started.start();
		recorder.current = started;
		setTesting({ id: providerId, type: "stt", phase: "recording" });
	}

	const run: VoiceTests["run"] = async (providerId, type, prepare) => {
		if (testing?.id === providerId && testing.phase === "recording") {
			recorder.current?.stop();
			return;
		}
		lastRun.current += 1;
		const thisRun = lastRun.current;
		dropRecording();
		setTesting({ id: providerId, type, phase: "testing" });
		setResults(({ [providerId]: _previous, ...others }) => others);
		const refused = await prepare?.();
		if (thisRun !== lastRun.current) return;
		if (refused || type === "tts") {
			finish(thisRun, providerId, refused ? { success: false, error: refused } : await speak(providerId, place));
			return;
		}
		try {
			await record(thisRun, providerId);
		} catch (err) {
			finish(thisRun, providerId, { text: null, error: micErrorText(err as { name?: string; message?: string }) });
		}
	};

	return { testing, results, run };
}
