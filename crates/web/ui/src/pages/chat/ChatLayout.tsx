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
import { useHeaderStep } from "./header-room";
import { PermissionModePicker } from "./PermissionModePicker";
import { ProjectPicker, projectMenuItem } from "./pickers/ProjectPicker";
import { SandboxImagePicker, SandboxToggle, sandboxImageMenuItem } from "./pickers/SandboxControls";
import { QueueTray } from "./QueueTray";
import { QuestionDock } from "./questions/QuestionDock";
import { SessionWork } from "./SessionWork";

/**
 * What the header gives up without room, the less useful first. `places` moves the choices of the place to the menu
 * of the session, as on a phone.
 */
type HeaderText = "image" | "project" | "runPlace" | "mode" | "places";
const GIVEN_UP: HeaderText[] = ["image", "project", "runPlace", "mode", "places"];
/** The name of a project says more than that there is none. */
const GIVEN_UP_IN_A_PROJECT: HeaderText[] = ["image", "runPlace", "project", "mode", "places"];
/** The reading width and the margins of the thread: a narrower column has no other width to offer. */
const ROOM_FOR_WIDTH_TOGGLE = 800;

interface ToolbarProps {
	menuItems: () => MenuItem[];
}

function Toolbar({ menuItems }: ToolbarProps): VNode {
	const { t } = useTranslation("chat");
	const bar = useRef<HTMLDivElement>(null);
	const order = sessionProjectId.value ? GIVEN_UP_IN_A_PROJECT : GIVEN_UP;
	const step = useHeaderStep(bar, order.length);
	const cuts = (text: HeaderText): boolean => order.indexOf(text) < step;
	const isCrowded = cuts("places");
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
				cuts("mode") && "chat-toolbar--tight",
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
				<PermissionModePicker iconOnly={cuts("mode")} />
			</div>
			<div className="chat-toolbar__space" />
			<div className="chat-toolbar__project">
				<ProjectPicker iconOnly={cuts("project")} />
			</div>
			<div id="canvasToggleMount" />
			<div id="gitStatusMount" />
			<div id="modStatusMount" />
			<SandboxToggle iconOnly={cuts("runPlace")} />
			<div className="chat-toolbar__image">
				<SandboxImagePicker iconOnly={cuts("image")} />
			</div>
			{hasOneWidth ? null : <ChatWidthToggle />}
			<div id="panesToggleMount" />
			<ApprovalsBadge />
			<div id="sessionHeaderToolbarMount" ref={setSelectorsMount} />
			<SessionHeader
				nameMount={nameMount}
				selectorsMount={selectorsMount}
				nodeIconOnly={cuts("runPlace")}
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
				<div className="chat-requests">
					<ApprovalDock />
					<QuestionDock />
				</div>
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
