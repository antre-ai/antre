import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Actions } from "../../../components/ui/Card";
import { IconButton } from "../../../components/ui/IconButton";
import { List, ListRow } from "../../../components/ui/List";
import { FormMessage } from "../../../components/ui/Notice";
import { EmptyState } from "../../../components/ui/States";
import { confirmAction } from "../../../confirm";
import { t } from "../../../i18n";
import { showToast } from "../../../ui";
import { personaText } from "../../../voice-provider-text";
import {
	deleteVoicePersona,
	setActiveVoicePersona,
	testTtsWithPersona,
	type VoicePersonaProviderBinding,
	type VoicePersonaResponse,
} from "../../../voice-utils";
import type { RpcResponse } from "../_shared";
import { focusRow } from "../focus-row";
import { NEW_PERSONA, PersonaEditDialog } from "./PersonaEditDialog";
import { playSpeech, testPhrase } from "./use-voice-tests";

const PROVIDER_NAMES: Record<string, string> = {
	openai: "OpenAI",
	elevenlabs: "ElevenLabs",
	google: "Google",
	piper: "Piper",
	coqui: "Coqui",
};

interface VoicePersonasPanelProps {
	personas: VoicePersonaResponse[];
	/** Reads the personas again. */
	onChanged: () => Promise<void>;
}

export function VoicePersonasPanel({ personas, onChanged }: VoicePersonasPanelProps): VNode {
	const [editing, setEditing] = useState<string | null>(null);
	return (
		<>
			{personas.length === 0 ? (
				<EmptyState compact title={t("settings:voice.noPersonas")} />
			) : (
				<List label={t("settings:voice.tabPersonas")}>
					{personas.map((entry) => (
						<PersonaRow
							key={entry.persona.id}
							entry={entry}
							onEdit={() => setEditing(entry.persona.id)}
							onChanged={onChanged}
						/>
					))}
				</List>
			)}
			<Actions>
				<Button variant="primary" icon="plus" onClick={() => setEditing(NEW_PERSONA)}>
					{t("settings:voice.addPersona")}
				</Button>
			</Actions>
			{editing === null ? null : (
				<PersonaEditDialog
					editingId={editing}
					existingPersona={personas.find(({ persona }) => persona.id === editing) ?? null}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						void onChanged();
					}}
				/>
			)}
		</>
	);
}

interface PersonaRowProps {
	entry: VoicePersonaResponse;
	onEdit: () => void;
	onChanged: () => Promise<void>;
}

const TEST_LABELS = {
	testing: "settings:voice.testing",
	playing: "settings:voice.playing",
	idle: "common:actions.test",
};

function voiceOf({ provider, voice_id }: VoicePersonaProviderBinding): string {
	const name = PROVIDER_NAMES[provider] ?? provider;
	return voice_id ? t("settings:voice.personaVoice", { provider: name, voice: voice_id }) : name;
}

function PersonaRow({ entry, onEdit, onChanged }: PersonaRowProps): VNode {
	const { persona, isActive } = entry;
	const name = personaText(entry, "label");
	const [test, setTest] = useState<keyof typeof TEST_LABELS>("idle");
	const [testError, setTestError] = useState<string | null>(null);

	async function runTest(): Promise<void> {
		setTestError(null);
		setTest("testing");
		try {
			const res = (await testTtsWithPersona(await testPhrase(), persona.id)) as RpcResponse;
			await playSpeech(res, () => setTest("idle"));
			setTest("playing");
		} catch (err) {
			setTestError((err as Error).message || t("settings:voice.ttsTestFailed"));
			setTest("idle");
		}
	}

	async function toggleActive(): Promise<void> {
		try {
			await setActiveVoicePersona(isActive ? null : persona.id);
			await onChanged();
		} catch (err) {
			showToast((err as Error).message, "error");
		}
	}

	async function remove(event: Event): Promise<void> {
		const row = (event.currentTarget as HTMLElement).closest("li");
		const answer = await confirmAction({
			title: t("settings:voice.deletePersonaTitle", { name }),
			text: t(isActive ? "settings:voice.deleteActivePersonaText" : "settings:voice.deletePersonaText"),
			confirmLabel: t("settings:voice.deletePersona"),
			tone: "danger",
		});
		if (answer !== "confirm") return;
		try {
			await deleteVoicePersona(persona.id);
			showToast(t("settings:voice.personaDeleted", { name }), "success");
			await focusRow(row, onChanged);
		} catch (err) {
			showToast((err as Error).message, "error");
		}
	}

	return (
		<ListRow
			title={<span>{name}</span>}
			selected={isActive}
			badges={isActive ? <Badge tone="accent">{t("settings:voice.activeBadge")}</Badge> : null}
			meta={
				<>
					{persona.description ? <div>{personaText(entry, "description")}</div> : null}
					{persona.prompt.profile ? <div>{personaText(entry, "profile")}</div> : null}
					{persona.provider_bindings?.length ? (
						<div>
							{t("settings:voice.personaVoices", { voices: persona.provider_bindings.map(voiceOf).join(", ") })}
						</div>
					) : null}
				</>
			}
			actions={
				<>
					<Button size="sm" busy={test !== "idle"} onClick={() => void runTest()}>
						{t(TEST_LABELS[test])}
					</Button>
					<Button size="sm" onClick={() => void toggleActive()}>
						{isActive ? t("settings:voice.deactivate") : t("settings:voice.activate")}
					</Button>
					<IconButton icon="edit" label={t("settings:voice.edit")} onClick={onEdit} />
					<IconButton
						icon="trash"
						tone="danger"
						label={t("common:actions.delete")}
						onClick={(event) => void remove(event)}
					/>
				</>
			}
		>
			{testError ? <FormMessage error={testError} /> : null}
		</ListRow>
	);
}
