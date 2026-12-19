import { useRef, useState } from "preact/hooks";
import * as gon from "../../../gon";
import { t } from "../../../i18n";
import * as S from "../../../state";
import { fetchPhrase } from "../../../tts-phrases";
import { showToast } from "../../../ui";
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
	if (err.name === "NotFoundError" || err.name === "NotAllowedError") return t("settings:voice.micAccess");
	if (err.name === "NotReadableError") return t("settings:voice.micBusy");
	return err.message || t("settings:voice.sttTestFailed");
}

/** A sentence to read aloud, with the names of the user and of the assistant. */
export function testPhrase(assistantName?: string): Promise<string> {
	const identity = gon.get("identity") as { user_name?: string; name?: string } | undefined;
	return fetchPhrase("settings", identity?.user_name || "friend", assistantName || identity?.name || "Antre");
}

/** Plays the answer of a speech call. False when it holds no sound. */
export function playSpeech(payload: SpeechPayload | undefined, onEnded?: () => void): boolean {
	if (!payload?.audio) return false;
	const bytes = decodeBase64Safe(payload.audio);
	const type = payload.mimeType || payload.content_type || "audio/mpeg";
	const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
	const audio = new Audio(url);
	audio.onerror = (e) => {
		console.error("[TTS] audio element error:", audio.error?.message || e);
		URL.revokeObjectURL(url);
	};
	audio.onended = () => {
		URL.revokeObjectURL(url);
		onEnded?.();
	};
	audio.play().catch((e: Error) => console.error("[TTS] play() failed:", e));
	return true;
}

async function speak(providerId: string): Promise<VoiceTestResult> {
	try {
		const res = (await testTts(await testPhrase(), providerId)) as RpcResponse;
		if (res?.ok && playSpeech(res.payload as SpeechPayload)) return { success: true, error: null };
		return {
			success: false,
			error: (res?.error as { message?: string })?.message || t("settings:voice.ttsTestFailed"),
		};
	} catch (err) {
		return { success: false, error: (err as Error).message || t("settings:voice.ttsTestFailed") };
	}
}

async function refusedUpload(resp: Response): Promise<VoiceTestResult> {
	const body = await resp.text();
	console.error("[STT] upload failed: status=%d body=%s", resp.status, body);
	let message = t("settings:voice.sttTestFailed");
	try {
		message = (JSON.parse(body) as { error?: string })?.error || message;
	} catch (_e) {
		// not JSON
	}
	return { text: null, error: `${message} (HTTP ${resp.status})` };
}

async function transcribe(providerId: string, audio: Blob): Promise<VoiceTestResult> {
	try {
		const resp = await transcribeAudio(S.activeSessionKey, providerId, audio);
		if (!resp.ok) return await refusedUpload(resp);
		const result = (await resp.json()) as TranscriptionResponse;
		if (!(result.ok && typeof result.transcription?.text === "string")) {
			return { text: null, error: result.transcriptionError || result.error || t("settings:voice.sttTestFailed") };
		}
		const text = result.transcription.text.trim();
		return { text: text || null, error: text ? null : t("settings:voice.noSpeech") };
	} catch (err) {
		return { text: null, error: (err as Error).message || t("settings:voice.sttTestFailed") };
	}
}

export interface VoiceTests {
	testing: VoiceTesting | null;
	results: Record<string, VoiceTestResult>;
	/** Starts the test of a provider; while it records, ends the recording. */
	run: (providerId: string, type: VoiceDirection) => void;
}

export function useVoiceTests(): VoiceTests {
	const [testing, setTesting] = useState<VoiceTesting | null>(null);
	const [results, setResults] = useState<Record<string, VoiceTestResult>>({});
	const recorder = useRef<MediaRecorder | null>(null);

	function finish(providerId: string, result: VoiceTestResult): void {
		setResults((previous) => ({ ...previous, [providerId]: result }));
		setTesting(null);
	}

	async function record(providerId: string): Promise<void> {
		const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
		const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
		const started = new MediaRecorder(stream, { mimeType });
		const chunks: Blob[] = [];
		started.ondataavailable = (e: BlobEvent) => {
			if (e.data.size > 0) chunks.push(e.data);
		};
		started.onstop = async () => {
			recorder.current = null;
			for (const track of stream.getTracks()) track.stop();
			setTesting({ id: providerId, type: "stt", phase: "transcribing" });
			finish(providerId, await transcribe(providerId, new Blob(chunks, { type: started.mimeType || mimeType })));
		};
		started.start();
		recorder.current = started;
		setTesting({ id: providerId, type: "stt", phase: "recording" });
	}

	async function run(providerId: string, type: VoiceDirection): Promise<void> {
		if (testing?.id === providerId && testing.phase === "recording") {
			recorder.current?.stop();
			return;
		}
		setTesting({ id: providerId, type, phase: "testing" });
		if (type === "tts") {
			finish(providerId, await speak(providerId));
			return;
		}
		try {
			await record(providerId);
		} catch (err) {
			showToast(micErrorText(err as { name?: string; message?: string }), "error");
			setTesting(null);
		}
	}

	return { testing, results, run: (providerId, type) => void run(providerId, type) };
}
