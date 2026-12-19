import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { TextField } from "../../../components/ui/Input";
import { FormMessage } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import {
	createVoicePersona,
	testTtsWithPersona,
	updateVoicePersona,
	type VoicePersonaPrompt,
	type VoicePersonaProviderBinding,
	type VoicePersonaResponse,
} from "../../../voice-utils";
import type { RpcResponse } from "../_shared";
import { playSpeech, testPhrase } from "./use-voice-tests";

/** In place of an id, for a persona that does not exist yet. */
export const NEW_PERSONA = "__new__";

interface PersonaEditDialogProps {
	editingId: string;
	existingPersona: VoicePersonaResponse | null;
	onClose: () => void;
	onSaved: () => void;
}

interface PersonaDraft {
	id: string;
	label: string;
	description: string;
	profile: string;
	style: string;
	accent: string;
	pacing: string;
	openaiVoice: string;
	openaiModel: string;
	elevenVoice: string;
}

function draftOf(existing: VoicePersonaResponse | null): PersonaDraft {
	const persona = existing?.persona;
	const binding = (provider: string): VoicePersonaProviderBinding | undefined =>
		persona?.provider_bindings?.find((candidate) => candidate.provider === provider);
	return {
		id: persona?.id ?? "",
		label: persona?.label ?? "",
		description: persona?.description ?? "",
		profile: persona?.prompt.profile ?? "",
		style: persona?.prompt.style ?? "",
		accent: persona?.prompt.accent ?? "",
		pacing: persona?.prompt.pacing ?? "",
		openaiVoice: binding("openai")?.voice_id ?? "",
		openaiModel: binding("openai")?.model ?? "gpt-4o-mini-tts",
		elevenVoice: binding("elevenlabs")?.voice_id ?? "",
	};
}

function promptOf({ profile, style, accent, pacing }: PersonaDraft): VoicePersonaPrompt {
	const filled = Object.entries({ profile, style, accent, pacing }).filter(([, text]) => text);
	return Object.fromEntries(filled) as VoicePersonaPrompt;
}

function bindingsOf({ openaiVoice, openaiModel, elevenVoice }: PersonaDraft): VoicePersonaProviderBinding[] {
	const bindings: VoicePersonaProviderBinding[] = [];
	if (openaiVoice || openaiModel) {
		bindings.push({ provider: "openai", voice_id: openaiVoice || undefined, model: openaiModel || undefined });
	}
	if (elevenVoice) bindings.push({ provider: "elevenlabs", voice_id: elevenVoice });
	return bindings;
}

/** Speaks with what is typed, for a persona the server does not know yet. */
function speakDraft(text: string, draft: PersonaDraft): Promise<unknown> {
	const { profile, style, accent, pacing } = draft;
	// Instructions for the model: they stay in English.
	const instructions = [
		t("settings:voiceModals.personaPrefix", { name: draft.label || t("settings:voiceModals.testName") }),
		profile ? `Profile: ${profile}` : "",
		style ? `Style: ${style}` : "",
		accent ? `Accent: ${accent}` : "",
		pacing ? `Pacing: ${pacing}` : "",
	]
		.filter(Boolean)
		.join("\n");
	return sendRpc("tts.convert", {
		text,
		instructions,
		...(draft.openaiVoice ? { voiceId: draft.openaiVoice } : {}),
		...(draft.openaiModel ? { model: draft.openaiModel } : {}),
	});
}

export function PersonaEditDialog({ editingId, existingPersona, onClose, onSaved }: PersonaEditDialogProps): VNode {
	const isNew = editingId === NEW_PERSONA;
	const [draft, setDraft] = useState(() => draftOf(existingPersona));
	const [saving, setSaving] = useState(false);
	const [testing, setTesting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function savePersona(): Promise<boolean> {
		const { id, label, description } = draft;
		setError(null);
		if (isNew && !(id && label)) {
			setError(t("settings:voiceModals.idLabelRequired"));
			return false;
		}
		setSaving(true);
		try {
			const details = {
				description: description || undefined,
				prompt: promptOf(draft),
				providerBindings: bindingsOf(draft),
			};
			if (isNew) await createVoicePersona({ id, label, ...details });
			else await updateVoicePersona(editingId, { label: label || undefined, ...details });
			return true;
		} catch (err: unknown) {
			setError(err instanceof Error ? err.message : String(err));
			return false;
		} finally {
			setSaving(false);
		}
	}

	async function save(): Promise<void> {
		if (await savePersona()) onSaved();
	}

	async function test(): Promise<void> {
		setTesting(true);
		try {
			const text = await testPhrase(draft.label);
			// A saved persona is tested by its id: the server must have the latest changes first.
			if (!isNew) await savePersona();
			const res = (await (isNew ? speakDraft(text, draft) : testTtsWithPersona(text, editingId))) as RpcResponse;
			if (res?.ok) playSpeech(res.payload as { audio?: string; mimeType?: string });
		} catch (_e) {
			/* ignore */
		} finally {
			setTesting(false);
		}
	}

	const field = (name: keyof PersonaDraft) => ({
		value: draft[name],
		onInput: (text: string) => setDraft((current) => ({ ...current, [name]: text })),
	});

	return (
		<Dialog
			open
			onClose={onClose}
			onSubmit={() => void save()}
			title={
				isNew ? t("settings:voiceModals.newPersona") : t("settings:voiceModals.editPersona", { name: draft.label })
			}
			footerStart={
				<Button busy={testing} onClick={() => void test()}>
					{testing ? t("common:status.testing") : t("settings:voiceModals.testVoice")}
				</Button>
			}
			footer={
				<>
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<Button type="submit" variant="primary" busy={saving}>
						{saving ? t("common:actions.saving") : isNew ? t("settings:voiceModals.create") : t("common:actions.save")}
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-6">
				<div className="flex min-w-0 flex-col gap-4">
					{isNew ? (
						<TextField
							label={t("settings:voiceModals.idLabel")}
							hint={t("settings:voiceModals.idHint")}
							mono
							placeholder="alfred"
							{...field("id")}
						/>
					) : null}
					<TextField
						label={t("settings:voiceModals.displayName")}
						placeholder={t("settings:voiceModals.displayNamePlaceholder")}
						{...field("label")}
					/>
					<TextField
						label={t("settings:voiceModals.description")}
						placeholder={t("settings:voiceModals.descriptionPlaceholder")}
						{...field("description")}
					/>
				</div>

				<Section title={t("settings:voiceModals.direction")} hint={t("settings:voiceModals.directionHint")}>
					<div className="flex min-w-0 flex-col gap-4">
						<TextField
							label={t("settings:voiceModals.profile")}
							placeholder={t("settings:voiceModals.profilePlaceholder")}
							{...field("profile")}
						/>
						<TextField
							label={t("settings:voiceModals.style")}
							placeholder={t("settings:voiceModals.stylePlaceholder")}
							{...field("style")}
						/>
						<TextField
							label={t("settings:voiceModals.accent")}
							placeholder={t("settings:voiceModals.accentPlaceholder")}
							{...field("accent")}
						/>
						<TextField
							label={t("settings:voiceModals.pacing")}
							placeholder={t("settings:voiceModals.pacingPlaceholder")}
							{...field("pacing")}
						/>
					</div>
				</Section>

				<Section title={t("settings:voiceModals.bindings")} hint={t("settings:voiceModals.bindingsHint")}>
					<div className="flex min-w-0 flex-col gap-4">
						<TextField
							label={t("settings:voiceModals.openaiVoice")}
							hint={t("settings:voiceModals.openaiVoiceHint")}
							placeholder="alloy"
							{...field("openaiVoice")}
						/>
						<TextField
							label={t("settings:voiceModals.openaiModel")}
							placeholder="gpt-4o-mini-tts"
							{...field("openaiModel")}
						/>
						<TextField
							label={t("settings:voiceModals.elevenlabsVoice")}
							mono
							placeholder="21m00Tcm4TlvDq8ikWAM"
							{...field("elevenVoice")}
						/>
					</div>
				</Section>

				{error ? <FormMessage error={error} /> : null}
			</div>
		</Dialog>
	);
}
