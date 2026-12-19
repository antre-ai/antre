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
import { PermissionModePicker, permissionMenuItem, warnsOfMode } from "./PermissionModePicker";
import { ProjectPicker, projectMenuItem } from "./pickers/ProjectPicker";
import { SandboxImagePicker, SandboxToggle, sandboxImageMenuItem } from "./pickers/SandboxControls";
import { QueueTray } from "./QueueTray";
import { QuestionDock } from "./questions/QuestionDock";
import { SessionWork } from "./SessionWork";

/**
 * What the header gives up without room, the less useful first: names go to the tooltip of their icon, `places` (where
 * the session runs) and `permissions` to the menu of the session, and `pull` keeps the state of the branch without the
 * number of its pull request.
 */
type HeaderPart = "image" | "project" | "runPlace" | "branch" | "mode" | "places" | "agent" | "pull" | "permissions";
const GIVEN_UP: HeaderPart[] = [
	"image",
	"project",
	"runPlace",
	"branch",
	"mode",
	"places",
	"agent",
	"pull",
	"permissions",
];
/** The name of a project says more than that there is none. */
const GIVEN_UP_IN_A_PROJECT: HeaderPart[] = ["image", "runPlace", "project", ...GIVEN_UP.slice(3)];
/** The reading width and the margins of the thread: a narrower column has no other width to offer. */
const ROOM_FOR_WIDTH_TOGGLE = 800;

interface ToolbarProps {
	menuItems: () => MenuItem[];
}

function Toolbar({ menuItems }: ToolbarProps): VNode {
	const { t } = useTranslation("chat");
	const bar = useRef<HTMLDivElement>(null);
	const givenUp = sessionProjectId.value ? GIVEN_UP_IN_A_PROJECT : GIVEN_UP;
	const order = warnsOfMode() ? givenUp.filter((part) => part !== "permissions") : givenUp;
	const step = useHeaderStep(bar, order.length);
	const cuts = (part: HeaderPart): boolean => order.indexOf(part) < step;
	const hasOneWidth = useNarrow(bar, ROOM_FOR_WIDTH_TOGGLE);
	const [nameMount, setNameMount] = useState<HTMLElement | null>(null);
	const [selectorsMount, setSelectorsMount] = useState<HTMLElement | null>(null);
	const allMenuItems = (): MenuItem[] => {
		const moved = cuts("places") || isPhone() ? [projectMenuItem(), sandboxImageMenuItem()] : [];
		if (cuts("permissions")) moved.unshift(permissionMenuItem());
		return [...moved, ...menuItems()].filter((item) => item !== null);
	};
	return (
		<div ref={bar} className="chat-toolbar" data-without={order.slice(0, step).join(" ")}>
			<div className="chat-toolbar__menu">
				<IconButton
					id="chatMenuBtn"
					icon="sidebar"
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
			<div id="sessionHeaderToolbarMount" ref={setSelectorsMount} />
			<ApprovalsBadge />
			{hasOneWidth ? null : <ChatWidthToggle />}
			<div id="panesToggleMount" />
			<SessionHeader
				nameMount={nameMount}
				selectorsMount={selectorsMount}
				agentIconOnly={cuts("agent")}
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
