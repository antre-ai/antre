// ── Where the next message is written ────────────────────────

import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { useFilePicker } from "../../components/ui/Files";
import { IconButton } from "../../components/ui/IconButton";
import { tipAttributes } from "../../components/ui/Tooltip";
import { useTranslation } from "../../i18n";
import { attachFiles, attachPastedFiles } from "../../media-drop";
import { Attachments } from "./Attachments";
import { ComposerSettings } from "./ComposerSettings";
import { ContextMeter } from "./ContextMeter";
import { FileMentionMenu } from "./FileMentions";
import { GoalBanner } from "./GoalBanner";
import { PermissionModePicker } from "./PermissionModePicker";
import { PromptSearch } from "./PromptSearch";
import { EffortPicker } from "./pickers/EffortPicker";
import { FastModeToggle } from "./pickers/FastModeToggle";
import { ModelPicker } from "./pickers/ModelPicker";
import { useRoomStep } from "./row-room";
import { RemovedAccountNotice, SessionAccountSelect } from "./SessionAccount";
import { SlashMenu } from "./SlashMenu";
import { StatusLine } from "./StatusLine";
import { SendButton } from "./send-button";
import { ConversationModeButton, Dictation, MicButton } from "./VoiceButtons";

function AttachButton(): VNode {
	const { t } = useTranslation("chat");
	const picker = useFilePicker({
		multiple: true,
		inputLabel: t("media.toAttach"),
		onPick: (files) => void attachFiles(files),
	});
	return (
		<>
			<IconButton id="attachBtn" icon="plus" label={t("attachFiles")} onClick={picker.open} />
			{picker.input}
		</>
	);
}

interface ComposerProps {
	onSend: () => void;
}

/** One line, where a narrow one gives up the name of the permission mode. */
function Footer({ onSend }: ComposerProps): VNode {
	const row = useRef<HTMLDivElement>(null);
	const step = useRoomStep(row, 1);
	return (
		<div ref={row} className="chat-composer-footer">
			<div className="chat-composer-tools">
				<AttachButton />
				<div id="permissionModeMount" className="contents">
					<PermissionModePicker iconOnly={step > 0} />
				</div>
			</div>
			<div className="chat-composer-actions">
				<ContextMeter />
				<div className="composer-pickers">
					<ModelPicker />
					<div id="composerAccountMount" className="contents">
						<SessionAccountSelect look="chip" />
					</div>
					<EffortPicker />
					<FastModeToggle />
				</div>
				<div className="composer-settings-slot">
					<ComposerSettings />
				</div>
				<MicButton />
				<ConversationModeButton />
				<SendButton onSend={onSend} />
			</div>
		</div>
	);
}

/** The text, the prompt sign and the meter belong to `chat-ui.ts`, which writes them in the elements drawn here. */
export function Composer({ onSend }: ComposerProps): VNode {
	const { t } = useTranslation("chat");
	const [box, setBox] = useState<HTMLElement | null>(null);
	const [field, setField] = useState<HTMLTextAreaElement | null>(null);
	return (
		<div className="chat-input-row">
			<div id="chatComposer" ref={setBox} className="chat-composer">
				<GoalBanner />
				<RemovedAccountNotice />
				<Dictation />
				<div id="canvasChipsMount" />
				<Attachments />
				<div className="chat-composer-input-line">
					<span
						id="chatCommandPrompt"
						className="chat-command-prompt chat-command-prompt-hidden"
						{...tipAttributes(t("commandPromptSymbol"))}
						aria-hidden="true"
					>
						$
					</span>
					<textarea
						id="chatInput"
						ref={setField}
						rows={1}
						enterkeyhint="send"
						className="chat-composer-textarea"
						onPaste={attachPastedFiles}
					/>
				</div>
				<Footer onSend={onSend} />
				{box && field ? (
					<>
						<SlashMenu field={field} anchor={box} onSend={onSend} />
						<FileMentionMenu field={field} anchor={box} />
						<PromptSearch field={field} anchor={box} />
					</>
				) : null}
			</div>
			<div id="statusLineMount">
				<StatusLine />
			</div>
		</div>
	);
}
