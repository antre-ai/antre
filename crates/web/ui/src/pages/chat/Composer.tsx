// ── Where the next message is written ────────────────────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { useFilePicker } from "../../components/ui/Files";
import { Icon } from "../../components/ui/Icon";
import { IconButton } from "../../components/ui/IconButton";
import { useTranslation } from "../../i18n";
import { attachFiles, attachPastedFiles } from "../../media-drop";
import { Attachments } from "./Attachments";
import { ComposerSettings } from "./ComposerSettings";
import { FileMentionMenu } from "./FileMentions";
import { GoalBanner } from "./GoalBanner";
import { PromptSearch } from "./PromptSearch";
import { EffortPicker } from "./pickers/EffortPicker";
import { FastModeToggle } from "./pickers/FastModeToggle";
import { ModelPicker } from "./pickers/ModelPicker";
import { RemovedAccountNotice, SessionAccountSelect } from "./SessionAccount";
import { SlashMenu } from "./SlashMenu";
import { StatusLine } from "./StatusLine";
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
			<IconButton id="attachBtn" icon="paperclip" label={t("attachFiles")} onClick={picker.open} />
			{picker.input}
		</>
	);
}

function Tools(): VNode {
	return (
		<div className="chat-composer-tools">
			<AttachButton />
			<MicButton />
			<ConversationModeButton />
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
		</div>
	);
}

interface ComposerProps {
	onSend: () => void;
	/** The button, which is also the one that stops the reply. */
	onSendClick: (event: MouseEvent) => void;
}

/**
 * The text, the prompt sign, the meter and the state of the button belong to
 * `chat-ui.ts`, which writes them in the elements drawn here.
 */
export function Composer({ onSend, onSendClick }: ComposerProps): VNode {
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
						title={t("commandPromptSymbol")}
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
				<div className="chat-composer-footer">
					<Tools />
					<div className="chat-composer-actions">
						<span id="tokenBar" className="token-bar an-meter" />
						<button id="sendBtn" type="button" className="composer-send" disabled onClick={onSendClick}>
							<span className="composer-send__arrow">
								<Icon name="arrow-up" />
							</span>
							<span className="composer-send__stop">
								<Icon name="stop" />
							</span>
						</button>
					</div>
				</div>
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
