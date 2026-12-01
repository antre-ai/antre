// ── Voice notes in the composer ─────────────────────────────
//
// A note recorded with the mic button or push-to-talk is transcribed into
// the composer (as it streams, when the STT can) for the user to edit and
// send. The recording is attached to the message only when the user ticks
// "Attach the recording". Cancel (or Esc) while recording or transcribing
// discards the audio and puts the composer back as it was. Conversation
// mode (VAD) still sends on its own and does not come through here.

import { signal } from "@preact/signals";
import { t } from "../../i18n";
import * as S from "../../state";

export type VoiceNotePhase = "recording" | "transcribing" | "ready";

interface VoiceNoteState {
	phase: VoiceNotePhase;
	attach: boolean;
}

export interface VoiceNoteProvider {
	id: string;
	label: string;
}

/** What `chat.send` and the transcript need for an attached recording. */
export interface VoiceNoteSend {
	extraParams: Record<string, unknown>;
	audioSrc: string;
	footnote?: string;
}

interface ComposerSnapshot {
	value: string;
	selectionStart: number;
	selectionEnd: number;
}

export const voiceNoteState = signal<VoiceNoteState | null>(null);

let snapshot: ComposerSnapshot | null = null;
let clip: { blob: Blob; provider: VoiceNoteProvider | null } | null = null;
let generation = 0;
let onCancelRecording: (() => void) | null = null;

function composer(): HTMLTextAreaElement | null {
	return S.chatInput as HTMLTextAreaElement | null;
}

function setComposer(value: string): void {
	const input = composer();
	if (!input) return;
	input.value = value;
	input.dispatchEvent(new Event("input"));
}

/** The composer text with `transcript` after what was there before. */
export function composerWithTranscript(before: string, transcript: string): string {
	const head = before.replace(/\s+$/, "");
	const text = transcript.trim();
	if (!text) return before;
	return head ? `${head} ${text}` : text;
}

/** Voice input registers how to stop the recording and reset the mic button. */
export function setVoiceNoteCancelHandler(handler: (() => void) | null): void {
	onCancelRecording = handler;
}

/** Recording or transcribing: the composer belongs to the voice note. */
export function voiceNoteBusy(): boolean {
	const phase = voiceNoteState.value?.phase;
	return phase === "recording" || phase === "transcribing";
}

/** Start a note: remember the composer and lock it. Returns the note's id. */
export function beginVoiceNote(): number {
	generation += 1;
	clip = null;
	const input = composer();
	snapshot = input
		? { value: input.value, selectionStart: input.selectionStart, selectionEnd: input.selectionEnd }
		: { value: "", selectionStart: 0, selectionEnd: 0 };
	if (input) input.readOnly = true;
	voiceNoteState.value = { phase: "recording", attach: false };
	return generation;
}

export function isCurrentVoiceNote(id: number): boolean {
	return id === generation && voiceNoteBusy();
}

/** Show the transcript so far (live transcription). */
export function showVoiceNoteText(id: number, transcript: string): void {
	if (!(isCurrentVoiceNote(id) && snapshot)) return;
	setComposer(composerWithTranscript(snapshot.value, transcript));
}

export function markVoiceNoteTranscribing(id: number): void {
	if (!isCurrentVoiceNote(id)) return;
	voiceNoteState.value = { phase: "transcribing", attach: false };
}

function unlockComposer(focus: boolean): void {
	const input = composer();
	if (!input) return;
	input.readOnly = false;
	if (!focus) return;
	input.focus();
	input.setSelectionRange(input.value.length, input.value.length);
}

/** The final transcript: the note waits in the composer for the user to send. */
export function finishVoiceNote(
	id: number,
	transcript: string,
	blob: Blob | null,
	provider: VoiceNoteProvider | null,
): void {
	if (!(isCurrentVoiceNote(id) && snapshot)) return;
	setComposer(composerWithTranscript(snapshot.value, transcript));
	snapshot = null;
	unlockComposer(true);
	clip = blob ? { blob, provider } : null;
	voiceNoteState.value = clip ? { phase: "ready", attach: false } : null;
}

/** Put the composer back as it was before the note and forget the audio. */
function restoreComposer(): void {
	const input = composer();
	if (input && snapshot) {
		setComposer(snapshot.value);
		input.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
	}
	snapshot = null;
	unlockComposer(false);
	input?.focus();
}

/** No usable transcript: same as cancelling, the composer is untouched. */
export function abandonVoiceNote(id: number): void {
	if (!isCurrentVoiceNote(id)) return;
	discardVoiceNote();
}

function discardVoiceNote(): void {
	generation += 1;
	clip = null;
	restoreComposer();
	voiceNoteState.value = null;
}

/** Cancel a note being recorded or transcribed. Returns false when there is none. */
export function cancelVoiceNote(): boolean {
	if (!voiceNoteBusy()) return false;
	discardVoiceNote();
	onCancelRecording?.();
	return true;
}

/** Keep the transcript but drop the recording. */
export function dropVoiceNoteRecording(): void {
	if (voiceNoteState.value?.phase !== "ready") return;
	clip = null;
	voiceNoteState.value = null;
}

async function uploadRecording(sessionKey: string, blob: Blob): Promise<string> {
	const resp = await fetch(`/api/sessions/${encodeURIComponent(sessionKey)}/upload`, {
		method: "POST",
		headers: { "Content-Type": blob.type || "audio/webm" },
		body: blob,
	});
	const payload = (await resp.json().catch(() => null)) as { ok?: boolean; filename?: unknown } | null;
	if (!(resp.ok && payload?.ok && typeof payload.filename === "string" && payload.filename.trim())) {
		throw new Error(t("chat:voiceNote.attachFailed"));
	}
	return payload.filename.trim();
}

/**
 * Called when the composer is sent: the recording to attach, or `null`. The
 * note ends either way; the recording is uploaded only when it is attached.
 */
export async function takeVoiceNoteForSend(sessionKey: string): Promise<VoiceNoteSend | null> {
	const state = voiceNoteState.value;
	const recording = clip;
	clip = null;
	voiceNoteState.value = null;
	if (!(state?.phase === "ready" && state.attach && recording)) return null;
	const filename = await uploadRecording(sessionKey, recording.blob);
	const extraParams: Record<string, unknown> = { _input_medium: "voice", _audio_filename: filename };
	if (recording.provider?.id) extraParams._stt_provider = recording.provider.id;
	return {
		extraParams,
		audioSrc: `/api/sessions/${encodeURIComponent(sessionKey)}/media/${encodeURIComponent(filename)}`,
		footnote: recording.provider ? `STT: ${recording.provider.label}` : undefined,
	};
}

/** Forget the note without touching the composer (session switch, page teardown). */
export function resetVoiceNote(): void {
	if (voiceNoteBusy()) {
		cancelVoiceNote();
		return;
	}
	generation += 1;
	clip = null;
	snapshot = null;
	voiceNoteState.value = null;
}

export function VoiceNoteBar() {
	const state = voiceNoteState.value;
	if (!state) return null;
	const label =
		state.phase === "recording"
			? t("chat:voiceNote.recording")
			: state.phase === "transcribing"
				? t("chat:voiceNote.transcribing")
				: t("chat:voiceNote.ready");
	return (
		<fieldset
			className="m-0 flex min-w-0 items-center gap-2 border-0 px-2 py-1 text-xs text-[var(--muted)]"
			aria-label={t("chat:voiceNote.label")}
		>
			<span className="icon icon-sm icon-microphone" aria-hidden="true" />
			<span role="status" aria-live="polite">
				{label}
			</span>
			{state.phase === "ready" ? (
				<>
					<label className="flex items-center gap-1">
						<input
							type="checkbox"
							checked={state.attach}
							onChange={(e) => {
								voiceNoteState.value = { ...state, attach: (e.currentTarget as HTMLInputElement).checked };
							}}
						/>
						{t("chat:voiceNote.attach")}
					</label>
					<button
						type="button"
						className="provider-btn provider-btn-secondary ml-auto px-2 py-0.5 text-xs"
						onClick={dropVoiceNoteRecording}
					>
						{t("chat:voiceNote.dismiss")}
					</button>
				</>
			) : (
				<button
					type="button"
					className="provider-btn provider-btn-secondary ml-auto px-2 py-0.5 text-xs"
					onClick={() => cancelVoiceNote()}
				>
					{t("chat:voiceNote.cancel")}
				</button>
			)}
		</fieldset>
	);
}
