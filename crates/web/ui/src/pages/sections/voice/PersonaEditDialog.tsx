import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { TextField } from "../../../components/ui/Input";
import { FormMessage } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { personaText } from "../../../voice-provider-text";
import {
	createVoicePersona,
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

interface PersonaDetails {
	prompt: VoicePersonaPrompt;
	bindings: VoicePersonaProviderBinding[];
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

/** What is typed, over what this dialog does not show. */
function detailsOf(draft: PersonaDraft, existing: VoicePersonaResponse | null): PersonaDetails {
	const { profile, style, accent, pacing, openaiVoice, openaiModel, elevenVoice } = draft;
	const stored = existing?.persona.provider_bindings ?? [];
	const bind = (provider: string, changes: Partial<VoicePersonaProviderBinding>): VoicePersonaProviderBinding => ({
		...stored.find((binding) => binding.provider === provider),
		provider,
		...changes,
	});
	const bindings = stored.filter(({ provider }) => provider !== "openai" && provider !== "elevenlabs");
	if (openaiVoice || openaiModel) {
		bindings.push(bind("openai", { voice_id: openaiVoice || undefined, model: openaiModel || undefined }));
	}
	if (elevenVoice) bindings.push(bind("elevenlabs", { voice_id: elevenVoice }));
	return {
		prompt: {
			...existing?.persona.prompt,
			profile: profile || undefined,
			style: style || undefined,
			accent: accent || undefined,
			pacing: pacing || undefined,
		},
		bindings,
	};
}

export function PersonaEditDialog({ editingId, existingPersona, onClose, onSaved }: PersonaEditDialogProps): VNode {
	const isNew = editingId === NEW_PERSONA;
	const [draft, setDraft] = useState(() => draftOf(existingPersona));
	const [missing, setMissing] = useState<{ id?: boolean; label?: boolean }>({});
	const [saving, setSaving] = useState(false);
	const [testing, setTesting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const errorRef = useRef<HTMLDivElement>(null);

	// The form is longer than the dialog: the reason would wait under what is on screen.
	useEffect(() => {
		if (error) errorRef.current?.scrollIntoView({ block: "nearest" });
	}, [error]);

	async function save(): Promise<void> {
		const id = draft.id.trim();
		const label = draft.label.trim();
		setError(null);
		setMissing({ id: isNew && !id, label: !label });
		if ((isNew && !id) || !label) return;
		const { prompt, bindings } = detailsOf(draft, existingPersona);
		setSaving(true);
		try {
			const details = { label, description: draft.description, prompt, providerBindings: bindings };
			if (isNew) await createVoicePersona({ id, ...details, description: draft.description || undefined });
			else await updateVoicePersona(editingId, details);
			onSaved();
		} catch (err: unknown) {
			setError((err as Error).message);
		} finally {
			setSaving(false);
		}
	}

	/** With what is typed, without saving it. */
	async function test(): Promise<void> {
		const { prompt, bindings } = detailsOf(draft, existingPersona);
		setError(null);
		setTesting(true);
		try {
			const res = await sendRpc("tts.convert", {
				text: await testPhrase(draft.label),
				persona: {
					...existingPersona?.persona,
					id: draft.id || "draft",
					label: draft.label || "Draft",
					prompt,
					provider_bindings: bindings,
				},
			});
			await playSpeech(res as RpcResponse);
		} catch (err: unknown) {
			setError((err as Error).message);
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
				existingPersona
					? t("settings:voiceModals.editPersona", { name: personaText(existingPersona, "label") })
					: t("settings:voiceModals.newPersona")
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
							error={missing.id ? t("settings:voiceModals.idRequired") : null}
							mono
							placeholder="alfred"
							{...field("id")}
						/>
					) : null}
					<TextField
						label={t("settings:voiceModals.displayName")}
						error={missing.label ? t("settings:voiceModals.nameRequired") : null}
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

				{error ? (
					<div ref={errorRef}>
						<FormMessage error={error} />
					</div>
				) : null}
			</div>
		</Dialog>
	);
}
