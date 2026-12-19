// ── Shared voice RPC wrappers and helpers ─────────────────────
//
// Used by page-settings.js and onboarding-view.js.

import { sendRpc } from "./helpers";
import { t } from "./i18n";
import type { RpcResponse } from "./types/rpc";

/**
 * Counterpart IDs between TTS and STT for providers that share an API key.
 * E.g. "elevenlabs" (TTS) <-> "elevenlabs-stt" (STT).
 */
export const VOICE_COUNTERPART_IDS: Record<string, string> = {
	elevenlabs: "elevenlabs-stt",
	"elevenlabs-stt": "elevenlabs",
	"google-tts": "google",
	google: "google-tts",
};

/**
 * Fetch all voice providers (TTS + STT).
 * Resolves with the RPC response; payload has `{ tts: [], stt: [] }`.
 */
export function fetchVoiceProviders<T = unknown>(): Promise<RpcResponse<T>> {
	return sendRpc<T>("voice.providers.all", {}, { waitForConnection: true });
}

/**
 * Toggle a voice provider on or off.
 */
export function toggleVoiceProvider(providerId: string, enabled: boolean, type: string): Promise<unknown> {
	return sendRpc("voice.provider.toggle", { provider: providerId, enabled, type });
}

interface SaveVoiceKeyOptions {
	voice?: string;
	model?: string;
	realtimeModel?: string;
	languageCode?: string;
	baseUrl?: string;
}

/**
 * Save an API key (and optional settings) for a voice provider.
 */
interface VoiceKeyPayload {
	provider: string;
	api_key: string;
	voice?: string;
	voiceId?: string;
	model?: string;
	realtimeModel?: string;
	languageCode?: string;
	baseUrl?: string;
}

export function saveVoiceKey(providerId: string, apiKey: string, opts?: SaveVoiceKeyOptions): Promise<unknown> {
	const payload: VoiceKeyPayload = { provider: providerId, api_key: apiKey };
	if (opts?.voice) {
		payload.voice = opts.voice;
		payload.voiceId = opts.voice;
	}
	if (typeof opts?.model === "string") payload.model = opts.model;
	if (typeof opts?.realtimeModel === "string") payload.realtimeModel = opts.realtimeModel;
	if (opts?.languageCode) payload.languageCode = opts.languageCode;
	if (typeof opts?.baseUrl === "string") payload.baseUrl = opts.baseUrl;
	return sendRpc("voice.config.save_key", payload);
}

interface SaveVoiceSettingsOptions {
	voice?: string;
	model?: string;
	realtimeModel?: string;
	languageCode?: string;
	baseUrl?: string;
}

/**
 * Save non-secret voice provider settings.
 */
interface VoiceSettingsPayload {
	provider: string;
	voice?: string;
	voiceId?: string;
	model?: string;
	realtimeModel?: string;
	languageCode?: string;
	baseUrl?: string;
}

export function saveVoiceSettings(providerId: string, opts?: SaveVoiceSettingsOptions): Promise<unknown> {
	const payload: VoiceSettingsPayload = { provider: providerId };
	if (opts?.voice) {
		payload.voice = opts.voice;
		payload.voiceId = opts.voice;
	}
	if (typeof opts?.model === "string") payload.model = opts.model;
	if (typeof opts?.realtimeModel === "string") payload.realtimeModel = opts.realtimeModel;
	if (opts?.languageCode) payload.languageCode = opts.languageCode;
	if (typeof opts?.baseUrl === "string") payload.baseUrl = opts.baseUrl;
	return sendRpc("voice.config.save_settings", payload);
}

/**
 * Convert text to speech via a given provider.
 */
export function testTts(text: string, providerId: string): Promise<unknown> {
	return sendRpc("tts.convert", { text, provider: providerId });
}

/**
 * Convert text to speech using a specific voice persona.
 */
export function testTtsWithPersona(text: string, personaId: string): Promise<unknown> {
	return sendRpc("tts.convert", { text, personaId });
}

/**
 * Upload an audio blob for STT transcription.
 * Returns raw fetch Response.
 */
export function transcribeAudio(sessionKey: string, providerId: string, audioBlob: Blob): Promise<Response> {
	return fetch(
		`/api/sessions/${encodeURIComponent(sessionKey)}/upload?transcribe=true&provider=${encodeURIComponent(providerId)}`,
		{
			method: "POST",
			headers: { "Content-Type": audioBlob.type || "audio/webm" },
			body: audioBlob,
		},
	);
}

// ── Voice Persona RPC wrappers ────────────────────────────────

export interface VoicePersonaPrompt {
	profile?: string;
	style?: string;
	accent?: string;
	pacing?: string;
	scene?: string;
	constraints?: string[];
}

export interface VoicePersonaProviderBinding {
	provider: string;
	voice_id?: string;
	model?: string;
	speed?: number;
	stability?: number;
	similarity_boost?: number;
	speaking_rate?: number;
	pitch?: number;
}

export interface VoicePersona {
	id: string;
	label: string;
	description?: string;
	provider?: string;
	fallback_policy: string;
	prompt: VoicePersonaPrompt;
	provider_bindings: VoicePersonaProviderBinding[];
}

export interface VoicePersonaResponse {
	persona: VoicePersona;
	isActive: boolean;
	/** The label, the description and the profile are the ones Antre ships. */
	isDefault?: boolean;
	createdAt: number;
	updatedAt: number;
}

interface PersonaListPayload {
	personas: VoicePersonaResponse[];
	active: string | null;
}

interface SetActivePayload {
	ok: boolean;
	active: string | null;
}

/** The payload of a call, or its refusal as an error. */
async function payloadOf<T>(call: Promise<RpcResponse>): Promise<T> {
	const { ok, payload, error } = await call;
	if (!ok) throw new Error(error?.serverMessage || error?.message || t("errors:generic.title"));
	return payload as T;
}

export function listVoicePersonas(): Promise<PersonaListPayload> {
	return payloadOf(sendRpc("voice.personas.list", {}));
}

export function createVoicePersona(params: {
	id: string;
	label: string;
	description?: string;
	provider?: string;
	fallbackPolicy?: string;
	prompt?: VoicePersonaPrompt;
	providerBindings?: VoicePersonaProviderBinding[];
}): Promise<VoicePersonaResponse> {
	return payloadOf(sendRpc("voice.personas.create", params));
}

export function updateVoicePersona(
	id: string,
	params: {
		label?: string;
		description?: string;
		provider?: string;
		fallbackPolicy?: string;
		prompt?: VoicePersonaPrompt;
		providerBindings?: VoicePersonaProviderBinding[];
	},
): Promise<VoicePersonaResponse> {
	return payloadOf(sendRpc("voice.personas.update", { id, ...params }));
}

export function deleteVoicePersona(id: string): Promise<{ ok: boolean }> {
	return payloadOf(sendRpc("voice.personas.delete", { id }));
}

export function setActiveVoicePersona(id: string | null): Promise<SetActivePayload> {
	return payloadOf(sendRpc("voice.personas.set_active", { id: id ?? "none" }));
}

/**
 * Decode a base64 (or base64url) string to a Uint8Array, tolerating
 * whitespace, URL-safe characters, and missing padding.
 */
export function decodeBase64Safe(input: string | null | undefined): Uint8Array {
	if (!input) return new Uint8Array();
	let normalized = String(input).replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
	while (normalized.length % 4) normalized += "=";
	let binary = "";
	try {
		binary = atob(normalized);
	} catch (_err) {
		throw new Error("Invalid base64 audio payload");
	}
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}
