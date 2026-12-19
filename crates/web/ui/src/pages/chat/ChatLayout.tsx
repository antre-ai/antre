// ── Layout of the chat page ──────────────────────────────────
//
// Drawn once when the page opens. The empty `*Mount` elements are filled by
// the modules they are named after.

import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { SessionHeader } from "../../components/SessionHeader";
import { DropArea } from "../../components/ui/Files";
import { useNarrow } from "../../components/ui/hooks";
import { IconButton } from "../../components/ui/IconButton";
import type { MenuItem } from "../../components/ui/Menu";
import { useTranslation } from "../../i18n";
import { attachFiles } from "../../media-drop";
import { toggleSessions } from "../../mobile";
import { ApprovalDock, ApprovalsBadge } from "./ApprovalDock";
import { Attachments } from "./Attachments";
import { Composer } from "./Composer";
import { ContextDialogs } from "./ContextDialogs";
import { ChatWidthToggle } from "./chat-width";
import { EditDialog } from "./EditDialog";
import { PermissionModePicker } from "./PermissionModePicker";
import { ProjectPicker } from "./pickers/ProjectPicker";
import { SandboxImagePicker, SandboxToggle } from "./pickers/SandboxControls";
import { QueueTray } from "./QueueTray";
import { QuestionDock } from "./questions/QuestionDock";
import { SessionWork } from "./SessionWork";
import { VoiceNoteBar } from "./VoiceNote";

/** Under these widths, the chips of the header lose their text: the less useful first. */
const ROOM_FOR_PLACES = 900;
const ROOM_FOR_MODE = 640;

interface ToolbarProps {
	menuItems: () => MenuItem[];
}

function Toolbar({ menuItems }: ToolbarProps): VNode {
	const { t } = useTranslation("chat");
	const bar = useRef<HTMLDivElement>(null);
	const cutsPlaces = useNarrow(bar, ROOM_FOR_PLACES);
	const cutsMode = useNarrow(bar, ROOM_FOR_MODE);
	const [nameMount, setNameMount] = useState<HTMLElement | null>(null);
	const [selectorsMount, setSelectorsMount] = useState<HTMLElement | null>(null);
	return (
		<div ref={bar} className="chat-toolbar">
			<div className="chat-toolbar__menu">
				<IconButton
					id="chatMenuBtn"
					icon="sidebar"
					size="md"
					label={t("common:labels.openSidebar")}
					aria-controls="sessionsPanel"
					onClick={(event) => {
						// The page closes the sidebar on a click anywhere else.
						event.stopPropagation();
						toggleSessions();
					}}
				/>
			</div>
			<div id="sessionNameMount" ref={setNameMount} />
			<div id="permissionModeMount">
				<PermissionModePicker iconOnly={cutsMode} />
			</div>
			<div className="chat-toolbar__space" />
			<ProjectPicker iconOnly={cutsPlaces} />
			<div id="canvasToggleMount" />
			<div id="gitStatusMount" />
			<div id="modStatusMount" />
			<SandboxToggle />
			<div className="chat-toolbar__wide">
				<SandboxImagePicker iconOnly={cutsPlaces} />
			</div>
			<div className="chat-toolbar__wide">
				<ChatWidthToggle />
			</div>
			<div id="panesToggleMount" />
			<ApprovalsBadge />
			<div id="sessionHeaderToolbarMount" ref={setSelectorsMount} />
			<SessionHeader nameMount={nameMount} selectorsMount={selectorsMount} extraMenuItems={menuItems} />
		</div>
	);
}

interface ChatLayoutProps extends ToolbarProps {
	onSend: () => void;
	onSendClick: (event: MouseEvent) => void;
}

export function ChatLayout({ menuItems, onSend, onSendClick }: ChatLayoutProps): VNode {
	const { t } = useTranslation("chat");
	return (
		<div className="relative flex min-h-0 min-w-0 flex-1">
			<DropArea
				className="chat-column"
				label={t("media.dropFiles")}
				onDrop={(data) => void attachFiles([...data.files])}
			>
				<Toolbar menuItems={menuItems} />
				<div id="messages" className="flex flex-col gap-2 p-4" role="log" aria-label={t("messagesLog")} />
				<div id="sessionWorkMount" className="session-work">
					<SessionWork />
				</div>
				<ApprovalDock />
				<QuestionDock />
				<QueueTray />
				<Attachments />
				<div className="composer-dock">
					<VoiceNoteBar />
				</div>
				<Composer onSend={onSend} onSendClick={onSendClick} />
			</DropArea>
			<div id="canvasPaneMount" className="contents" />
			<div id="sideDockMount" className="contents" />
			<EditDialog />
			<ContextDialogs />
		</div>
	);
}
