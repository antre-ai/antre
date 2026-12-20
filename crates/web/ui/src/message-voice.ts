// ── Spoken version of a reply ───────────────────────────────

import { callRpc } from "./helpers";
import { t } from "./i18n";

const PROVIDER_NAMES: Record<string, string> = {
	elevenlabs: "ElevenLabs",
	openai: "OpenAI TTS",
	google: "Google Cloud TTS",
	piper: "Piper",
	coqui: "Coqui TTS",
};

/** "Voice by OpenAI TTS": which provider read the reply out. */
export function voiceProviderText(provider: string): string {
	return t("chat:msgVoice.footer", { provider: PROVIDER_NAMES[provider] ?? provider });
}

interface VoiceRequest {
	sessionKey: string;
	runId?: string;
	messageIndex?: number;
}

interface GeneratedVoice {
	/** Path of the recording in the files of the session. */
	audio: string;
	ttsProvider?: string;
}

/** Ask the server to read a reply out. Throws why it cannot. */
export async function generateVoice({ sessionKey, runId, messageIndex }: VoiceRequest): Promise<GeneratedVoice> {
	const saved = messageIndex !== undefined && Number.isInteger(messageIndex) && messageIndex >= 0;
	if (!(runId || saved)) throw new Error(t("chat:msgActions.noVoice"));
	const { audio, ttsProvider } = await callRpc<Partial<GeneratedVoice>>("sessions.voice.generate", {
		key: sessionKey,
		...(runId ? { runId } : {}),
		...(saved ? { messageIndex } : {}),
	});
	if (!audio) throw new Error(t("common:errors.unknown"));
	return { audio, ttsProvider };
}
