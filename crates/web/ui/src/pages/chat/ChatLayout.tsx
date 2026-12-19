// ── Layout of the chat page ──────────────────────────────────
//
// Drawn once when the page opens. The empty `*Mount` elements are filled by
// the modules they are named after.

import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { SessionHeader } from "../../components/SessionHeader";
import { classNames } from "../../components/ui/class-names";
import { DropArea } from "../../components/ui/Files";
import { useNarrow } from "../../components/ui/hooks";
import { IconButton } from "../../components/ui/IconButton";
import type { MenuItem } from "../../components/ui/Menu";
import { isPhone } from "../../components/ui/viewport";
import { useTranslation } from "../../i18n";
import { attachFiles } from "../../media-drop";
import { toggleSessions } from "../../mobile";
import { sessionProjectId } from "../../project-combo";
import { ApprovalDock, ApprovalsBadge } from "./ApprovalDock";
import { Composer } from "./Composer";
import { ContextDialogs } from "./ContextDialogs";
import { ChatWidthToggle } from "./chat-width";
import { EditDialog } from "./EditDialog";
import { PermissionModePicker } from "./PermissionModePicker";
import { ProjectPicker, projectMenuItem } from "./pickers/ProjectPicker";
import { SandboxImagePicker, SandboxToggle, sandboxImageMenuItem } from "./pickers/SandboxControls";
import { QueueTray } from "./QueueTray";
import { QuestionDock } from "./questions/QuestionDock";
import { SessionWork } from "./SessionWork";

/** Under these widths of the header its chips lose their text: the less useful first. */
const ROOM_FOR_PLACES = 900;
/** A project brings its own name and the one of its branch. */
const ROOM_FOR_IMAGE_WITH_PROJECT = 1400;
const ROOM_FOR_RUN_PLACE_WITH_PROJECT = 1100;
const ROOM_FOR_STATES = 760;
/** Under this one, as on a phone, the choices of the place are in the menu of the session. */
const ROOM_FOR_PLACE_CHIPS = 480;
/** The reading width and the margins of the thread: a narrower column has no other width to offer. */
const ROOM_FOR_WIDTH_TOGGLE = 800;

interface ToolbarProps {
	menuItems: () => MenuItem[];
}

function Toolbar({ menuItems }: ToolbarProps): VNode {
	const { t } = useTranslation("chat");
	const bar = useRef<HTMLDivElement>(null);
	const hasProject = sessionProjectId.value !== "";
	const cutsPlaces = useNarrow(bar, ROOM_FOR_PLACES);
	const cutsImage = useNarrow(bar, hasProject ? ROOM_FOR_IMAGE_WITH_PROJECT : ROOM_FOR_PLACES);
	const cutsRunPlace = useNarrow(bar, hasProject ? ROOM_FOR_RUN_PLACE_WITH_PROJECT : ROOM_FOR_STATES);
	const cutsStates = useNarrow(bar, ROOM_FOR_STATES);
	const isCrowded = useNarrow(bar, ROOM_FOR_PLACE_CHIPS);
	const hasOneWidth = useNarrow(bar, ROOM_FOR_WIDTH_TOGGLE);
	const [nameMount, setNameMount] = useState<HTMLElement | null>(null);
	const [selectorsMount, setSelectorsMount] = useState<HTMLElement | null>(null);
	const allMenuItems = (): MenuItem[] => {
		if (!(isCrowded || isPhone())) return menuItems();
		return [projectMenuItem(), sandboxImageMenuItem(), ...menuItems()].filter((item) => item !== null);
	};
	return (
		<div
			ref={bar}
			className={classNames(
				"chat-toolbar",
				hasProject && cutsImage && "chat-toolbar--filled",
				cutsStates && "chat-toolbar--tight",
				isCrowded && "chat-toolbar--crowded",
			)}
		>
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
				<PermissionModePicker iconOnly={cutsStates} />
			</div>
			<div className="chat-toolbar__space" />
			<div className="chat-toolbar__project">
				<ProjectPicker iconOnly={cutsPlaces} />
			</div>
			<div id="canvasToggleMount" />
			<div id="gitStatusMount" />
			<div id="modStatusMount" />
			<SandboxToggle iconOnly={cutsRunPlace} />
			<div className="chat-toolbar__image">
				<SandboxImagePicker iconOnly={cutsImage} />
			</div>
			{hasOneWidth ? null : <ChatWidthToggle />}
			<div id="panesToggleMount" />
			<ApprovalsBadge />
			<div id="sessionHeaderToolbarMount" ref={setSelectorsMount} />
			<SessionHeader
				nameMount={nameMount}
				selectorsMount={selectorsMount}
				nodeIconOnly={cutsRunPlace}
				extraMenuItems={allMenuItems}
			/>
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
				<Composer onSend={onSend} onSendClick={onSendClick} />
			</DropArea>
			<div id="canvasPaneMount" className="contents" />
			<div id="sideDockMount" className="contents" />
			<EditDialog />
			<ContextDialogs />
		</div>
	);
}
