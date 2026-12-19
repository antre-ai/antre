import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Actions } from "../../../components/ui/Card";
import { IconButton } from "../../../components/ui/IconButton";
import { List, ListRow } from "../../../components/ui/List";
import { EmptyState } from "../../../components/ui/States";
import { t } from "../../../i18n";
import { personaText } from "../../../voice-provider-text";
import {
	deleteVoicePersona,
	setActiveVoicePersona,
	testTtsWithPersona,
	type VoicePersonaResponse,
} from "../../../voice-utils";
import type { RpcResponse } from "../_shared";
import { NEW_PERSONA, PersonaEditDialog } from "./PersonaEditDialog";
import { playSpeech, testPhrase } from "./use-voice-tests";

interface VoicePersonasPanelProps {
	personas: VoicePersonaResponse[];
	/** Reads the personas again. */
	onChanged: () => void;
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
						onChanged();
					}}
				/>
			)}
		</>
	);
}

interface PersonaRowProps {
	entry: VoicePersonaResponse;
	onEdit: () => void;
	onChanged: () => void;
}

const TEST_LABELS = {
	testing: "settings:voice.testing",
	playing: "settings:voice.playing",
	idle: "common:actions.test",
};

function PersonaRow({ entry, onEdit, onChanged }: PersonaRowProps): VNode {
	const { persona, isActive } = entry;
	const [test, setTest] = useState<keyof typeof TEST_LABELS>("idle");

	async function runTest(): Promise<void> {
		setTest("testing");
		try {
			const res = (await testTtsWithPersona(await testPhrase(), persona.id)) as RpcResponse;
			if (res?.ok && playSpeech(res.payload as { audio?: string; mimeType?: string }, () => setTest("idle"))) {
				setTest("playing");
				return;
			}
		} catch (_e) {
			/* ignore */
		}
		setTest("idle");
	}

	return (
		<ListRow
			title={<span>{personaText(entry, "label")}</span>}
			selected={isActive}
			badges={
				<>
					{isActive ? <Badge tone="accent">{t("settings:voice.activeBadge")}</Badge> : null}
					{(persona.provider_bindings || []).map((binding) => (
						<Badge key={binding.provider} outline>
							{binding.voice_id ? `${binding.provider}: ${binding.voice_id}` : binding.provider}
						</Badge>
					))}
				</>
			}
			meta={
				<>
					{persona.description ? <div className="truncate">{personaText(entry, "description")}</div> : null}
					{persona.prompt.profile ? <div className="truncate">{personaText(entry, "profile")}</div> : null}
				</>
			}
			actions={
				<>
					<Button size="sm" busy={test !== "idle"} onClick={() => void runTest()}>
						{t(TEST_LABELS[test])}
					</Button>
					<IconButton icon="edit" label={t("settings:voice.edit")} onClick={onEdit} />
					<Button size="sm" onClick={() => void setActiveVoicePersona(isActive ? null : persona.id).then(onChanged)}>
						{isActive ? t("settings:voice.deactivate") : t("settings:voice.activate")}
					</Button>
					<IconButton
						icon="trash"
						tone="danger"
						label={t("common:actions.remove")}
						onClick={() => void deleteVoicePersona(persona.id).then(onChanged)}
					/>
				</>
			}
		/>
	);
}
