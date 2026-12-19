// What the gateway says about voice providers, and the state of their tests.

export interface VoiceProviderData {
	id: string;
	name: string;
	type?: string;
	category?: string;
	available?: boolean;
	enabled?: boolean;
	preferred?: boolean;
	keySource?: string;
	settingsSummary?: string;
	binaryPath?: string;
	status?: string;
	keyPlaceholder?: string;
	keyUrl?: string;
	keyUrlLabel?: string;
	capabilities?: {
		baseUrl?: boolean;
		customModel?: boolean;
		modelChoices?: string[];
		realtimeModelChoices?: string[];
	};
	settings?: {
		baseUrl?: string;
		voiceId?: string;
		voice?: string;
		model?: string;
		realtimeModel?: string;
		languageCode?: string;
	};
}

/** A voice or a model that the account of the user can use. */
export interface CatalogEntry {
	id: string;
	name: string;
}

export type VoiceDirection = "stt" | "tts";

export interface VoiceTesting {
	id: string;
	type: VoiceDirection;
	phase: "testing" | "recording" | "transcribing";
}

export interface VoiceTestResult {
	text?: string | null;
	success?: boolean;
	error?: string | null;
}

export interface VoxtralRequirements {
	os?: string;
	arch?: string;
	compatible?: boolean;
	reasons?: string[];
	python?: { available?: boolean; version?: string };
	cuda?: { available?: boolean; gpu_name?: string; memory_mb?: number };
}
