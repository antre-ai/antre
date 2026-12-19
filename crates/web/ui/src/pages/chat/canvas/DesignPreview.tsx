// ── Design preview: version picker, tools, frame and comments ──

import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Actions } from "../../../components/ui/Card";
import { CopyField } from "../../../components/ui/CopyButton";
import { classNames } from "../../../components/ui/class-names";
import { RetryNotice } from "../../../components/ui/Failures";
import { useNarrow } from "../../../components/ui/hooks";
import type { IconName } from "../../../components/ui/Icon";
import { IconButton } from "../../../components/ui/IconButton";
import { focusNext } from "../../../components/ui/kept-focus";
import { MenuButton, type MenuItem } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { Segmented } from "../../../components/ui/Segmented";
import { Select } from "../../../components/ui/Select";
import { Loading } from "../../../components/ui/States";
import { tipAttributes } from "../../../components/ui/Tooltip";
import { isTouch } from "../../../components/ui/viewport";
import { formatPercent } from "../../../format";
import { useTranslation } from "../../../i18n";
import { reasonOf } from "../../../refusal";
import { publishDesign } from "./api";
import { fromFrame, type PinMarker, parseFrameMessage, postToFrame, withHostHash } from "./bridge";
import { COMMENT_TOOL_ID, CommentsFooter, CommentsPanel } from "./CommentsPanel";
import { downloadExport } from "./download";
import { focusComposer } from "./focus";
import { SandboxFrame } from "./SandboxFrame";
import {
	activeDesign,
	addElementContext,
	comments,
	designs,
	mode,
	openDesign,
	type PaneMode,
	paneError,
	pendingComment,
	previewLink,
	recordFrameError,
	reloadNonce,
	retryOpen,
	revertToVersion,
	selectVersion,
	setMode,
	shownVersion,
	uncoverChat,
	versions,
	viewport,
} from "./store";
import { type ExportFormat, type PublishedLink, VIEWPORT_WIDTHS, type Viewport } from "./types";
import { useFrameFit } from "./use-frame-fit";
import { versionReason } from "./version-reason";

const VIEWPORTS: { id: Viewport; icon: IconName }[] = [
	{ id: "mobile", icon: "smartphone" },
	{ id: "tablet", icon: "tablet" },
	{ id: "desktop", icon: "monitor" },
];

/** The live files, in the list of versions. */
const LIVE = "live";

const VERSION_ID = "canvas-version";
const RETRY_ID = "canvas-retry";
const focusVersion = () => focusNext(`#${VERSION_ID}`);

/** Under this width of the toolbar, the buttons of one line lose their texts. */
const NARROW_TOOLBAR_PX = 480;

const EXPORTS: ExportFormat[] = ["html", "zip", "png", "pdf"];

function PublishResult({ published, onClose }: { published: PublishedLink; onClose: () => void }) {
	const { t } = useTranslation("canvas");
	return (
		<Notice
			tone="ok"
			title={t(published.visibility === "public" ? "publishedPublic" : "publishedPrivate", {
				version: published.version,
			})}
			onDismiss={onClose}
			data-testid="canvas-published"
		>
			<div className="flex flex-col gap-2">
				<CopyField label={t("publishedUrl")} value={published.url} />
				{published.accessKey ? <p>{t("accessKeyNote")}</p> : null}
			</div>
		</Notice>
	);
}

/** Nothing to choose from while the chat has one design. */
function DesignPicker({ narrow }: { narrow: boolean }) {
	const { t } = useTranslation("canvas");
	if (designs.value.length < 2) return null;
	const getMenu = (): { label: string; items: MenuItem[] } => ({
		label: t("designs"),
		items: designs.value.map((entry) => ({
			id: `design-${entry.id}`,
			label: entry.title,
			checked: entry.id === activeDesign.value?.id,
			onSelect: () => void openDesign(entry.id),
		})),
	});
	if (narrow) return <MenuButton getMenu={getMenu} label={t("switchDesign")} icon="palette" />;
	return (
		<MenuButton getMenu={getMenu} label={t("designs")} icon="palette" variant="ghost">
			{t("sectionDesigns")}
		</MenuButton>
	);
}

function VersionPicker() {
	const { t } = useTranslation("canvas");
	const design = activeDesign.value;
	const shown = shownVersion.value;
	if (!design) return null;
	return (
		<div className="canvas-toolbar__select">
			<Select
				id={VERSION_ID}
				size="sm"
				aria-label={t("version")}
				value={shown === null ? LIVE : String(shown)}
				onChange={(value) => void selectVersion(value === LIVE ? null : Number(value))}
				options={[
					{ value: LIVE, label: t("liveVersion", { version: design.currentVersion }) },
					...versions.value.map((version) => ({
						value: String(version.version),
						label: t("versionOption", { version: version.version, reason: versionReason(version) }),
					})),
				]}
			/>
		</div>
	);
}

/** Says that the design has changed since the version on screen, and takes it back. */
function OldVersionNotice() {
	const { t } = useTranslation("canvas");
	const [busy, setBusy] = useState(false);
	const design = activeDesign.value;
	const shown = shownVersion.value;
	if (!design || shown === null || shown === design.currentVersion) return null;
	const revert = async () => {
		setBusy(true);
		await revertToVersion(shown);
		setBusy(false);
		if (shownVersion.value === null) focusVersion();
	};
	return (
		<Notice
			tone="neutral"
			compact
			actions={
				<Button size="sm" icon="rewind" busy={busy} onClick={() => void revert()}>
					{t("revertTo", { version: shown })}
				</Button>
			}
		>
			{t("oldVersion", { version: shown, latest: design.currentVersion })}
		</Notice>
	);
}

/** One of the two ways to click in the frame: on until it is used, pressed again or cancelled. */
interface PickTool {
	mode: Exclude<PaneMode, "view">;
	id: string;
	icon: IconName;
	label: string;
	hint: string;
}

const PICK_TOOLS: PickTool[] = [
	{ mode: "pick", id: "canvas-tool-pick", icon: "pointer", label: "pick", hint: "pickHint" },
	{ mode: "comment", id: COMMENT_TOOL_ID, icon: "chat", label: "comment", hint: "commentHint" },
];

function PickNotice({ onCancel }: { onCancel: () => void }) {
	const { t } = useTranslation("canvas");
	const current = mode.value;
	if (current === "view") return null;
	const text = current === "pick" ? "pickActive" : "commentActive";
	return (
		<Notice
			tone="neutral"
			compact
			actions={
				<Button variant="ghost" size="sm" onClick={onCancel}>
					{t("common:actions.cancel")}
				</Button>
			}
		>
			{t(isTouch() ? `${text}Touch` : text)}
		</Notice>
	);
}

/** What went wrong with the design shown, or the way to ask again for one that did not open. */
function FailureNotice() {
	const { t } = useTranslation("canvas");
	const failure = paneError.value;
	if (!failure) return null;
	if (previewLink.value !== null) {
		return (
			<Notice tone="error" onDismiss={() => (paneError.value = null)}>
				{failure}
			</Notice>
		);
	}
	const retry = () => {
		focusNext(`#${VERSION_ID}`, `#${RETRY_ID}`);
		retryOpen();
	};
	return (
		<RetryNotice title={t("openFailed")} retryId={RETRY_ID} onRetry={retry}>
			{failure}
		</RetryNotice>
	);
}

export function DesignPreview() {
	const { t } = useTranslation("canvas");
	const frameRef = useRef<HTMLIFrameElement | null>(null);
	const toolbarRef = useRef<HTMLDivElement>(null);
	const narrow = useNarrow(toolbarRef, NARROW_TOOLBAR_PX);
	const fit = useFrameFit(VIEWPORT_WIDTHS[viewport.value]);
	// Key of the frame whose bridge reported ready. Compared with the current
	// key instead of reset in an effect: a fast frame can report before the
	// effect would run, and the reset would then lose its "ready".
	const [readyFrame, setReadyFrame] = useState<string | null>(null);
	const [focusedComment, setFocusedComment] = useState<string | null>(null);
	const [published, setPublished] = useState<PublishedLink | null>(null);
	const [busy, setBusy] = useState(false);
	const design = activeDesign.value;
	const link = previewLink.value;
	const currentMode = mode.value;
	const frameKey = link ? `${link.url}#${reloadNonce.value}` : null;
	const ready = frameKey !== null && readyFrame === frameKey;

	const onFrame = useCallback((frame: HTMLIFrameElement | null) => {
		frameRef.current = frame;
	}, []);

	useEffect(() => {
		if (!ready) return;
		postToFrame(frameRef.current, { type: currentMode === "view" ? "pick.stop" : "pick.start" });
	}, [currentMode, ready]);

	const pins: PinMarker[] = comments.value.map((comment, index) => ({
		id: comment.id,
		n: index + 1,
		mid: comment.mid,
		selector: comment.selector,
		x: comment.x,
		y: comment.y,
	}));
	const pinsKey = JSON.stringify(pins);
	useEffect(() => {
		if (ready) postToFrame(frameRef.current, { type: "pins", pins });
		// biome-ignore lint/correctness/useExhaustiveDependencies: pinsKey stands for pins.
	}, [pinsKey, ready]);

	useEffect(() => {
		setPublished(null);
	}, [design?.id]);

	const onMessage = (event: MessageEvent) => {
		if (!fromFrame(event, frameRef.current)) return;
		const message = parseFrameMessage(event.data);
		if (!message) return;
		switch (message.type) {
			case "ready":
				setReadyFrame(frameKey);
				break;
			case "pick.result":
				if (mode.value === "pick") {
					addElementContext(message.element);
					mode.value = "view";
					uncoverChat();
					focusComposer();
				} else if (mode.value === "comment") {
					pendingComment.value = message.element;
					mode.value = "view";
				}
				break;
			case "pick.cancel":
				mode.value = "view";
				break;
			case "error":
				recordFrameError(message);
				break;
			case "pin.open":
				setFocusedComment(message.id);
				break;
			default:
				break;
		}
	};

	const publish = async (visibility: "public" | "private") => {
		if (!design) return;
		setBusy(true);
		try {
			setPublished(await publishDesign(design.id, shownVersion.value, visibility));
		} catch (error) {
			paneError.value = reasonOf(error);
		} finally {
			setBusy(false);
		}
	};

	const exportMenu = (): { label: string; items: MenuItem[] } | null =>
		design
			? {
					label: t("export"),
					items: EXPORTS.map((format) => ({
						id: `export-${format}`,
						label: t(`export_${format}`),
						icon: "file",
						onSelect: () => downloadExport(design.id, format, shownVersion.value),
					})),
				}
			: null;

	const publishMenu = (): { label: string; items: MenuItem[] } | null =>
		design
			? {
					label: t("publish"),
					items: [
						{
							id: "publish-private",
							label: t("publishPrivate"),
							icon: "lock",
							onSelect: () => void publish("private"),
						},
						{
							id: "publish-public",
							label: t("publishPublic"),
							icon: "globe",
							onSelect: () => void publish("public"),
						},
					],
				}
			: null;

	const cancelPick = () => {
		const tool = PICK_TOOLS.find((entry) => entry.mode === mode.value);
		mode.value = "view";
		focusNext(`#${tool?.id ?? VERSION_ID}`);
	};

	const atScale = t("scaled", { percent: formatPercent(fit.scale) });

	return (
		<>
			{design ? (
				<div ref={toolbarRef} className="canvas-toolbar">
					<div className="canvas-toolbar__view">
						<DesignPicker narrow={narrow} />
						<VersionPicker />
						<Segmented
							label={t("viewport")}
							size="sm"
							className="flex-none"
							value={viewport.value}
							onChange={(next) => (viewport.value = next)}
							options={VIEWPORTS.map((entry) => ({
								value: entry.id,
								label: t(`viewport_${entry.id}`),
								icon: entry.icon,
								iconOnly: true,
							}))}
						/>
						{fit.scale < 1 ? (
							<span
								className="an-type-caption text-ink-muted"
								{...tipAttributes(atScale, atScale)}
								data-testid="canvas-scale"
							>
								<span className="sr-only">{atScale}</span>
								<span aria-hidden="true">{formatPercent(fit.scale)}</span>
							</span>
						) : null}
					</div>
					<div className="canvas-toolbar__acts">
						<fieldset className="canvas-toolbar__group" aria-label={t("tools")}>
							{PICK_TOOLS.map((tool) => {
								const shared = {
									id: tool.id,
									icon: tool.icon,
									pressed: currentMode === tool.mode,
									title: t(tool.hint),
									onClick: () => setMode(tool.mode),
								};
								return narrow ? (
									<IconButton key={tool.mode} label={t(tool.label)} {...shared} />
								) : (
									<Button key={tool.mode} variant="ghost" size="sm" {...shared}>
										{t(tool.label)}
									</Button>
								);
							})}
						</fieldset>
						<Actions className="ml-auto">
							<MenuButton getMenu={exportMenu} label={t("export")} icon="download">
								{t("export")}
							</MenuButton>
							<MenuButton
								getMenu={publishMenu}
								label={t(busy ? "publishing" : "publish")}
								icon="upload"
								variant="primary"
								busy={busy}
							>
								{t(busy ? "publishing" : "publish")}
							</MenuButton>
						</Actions>
					</div>
				</div>
			) : null}
			<div className="canvas-pane__body">
				<FailureNotice />
				<div className="canvas-news" aria-live="polite">
					{published ? <PublishResult published={published} onClose={() => setPublished(null)} /> : null}
					<OldVersionNotice />
					<PickNotice onCancel={cancelPick} />
				</div>
				<div
					ref={fit.ref}
					className={classNames("canvas-stage", fit.scale < 1 && "is-scaled")}
					hidden={!link && paneError.value !== null}
				>
					{link ? (
						<SandboxFrame
							key={frameKey ?? undefined}
							src={withHostHash(link.url)}
							title={t("frameTitle", { title: design?.title ?? "" })}
							className="canvas-frame"
							style={fit.style}
							onMessage={onMessage}
							onFrame={onFrame}
							testId="canvas-frame"
						/>
					) : (
						<Loading block />
					)}
				</div>
				<CommentsPanel
					focusedId={focusedComment}
					onHighlight={(target) => postToFrame(frameRef.current, { type: "highlight", ...target })}
				/>
			</div>
			<CommentsFooter />
		</>
	);
}
