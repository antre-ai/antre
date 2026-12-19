// ── Design preview: version picker, tools, frame and comments ──

import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Actions } from "../../../components/ui/Card";
import { CopyField } from "../../../components/ui/CopyButton";
import type { IconName } from "../../../components/ui/Icon";
import { MenuButton, type MenuItem } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { Segmented } from "../../../components/ui/Segmented";
import { Select } from "../../../components/ui/Select";
import { Loading } from "../../../components/ui/States";
import { useTranslation } from "../../../i18n";
import { exportUrl, publishDesign } from "./api";
import { fromFrame, type PinMarker, parseFrameMessage, postToFrame, withHostHash } from "./bridge";
import { CommentsPanel } from "./CommentsPanel";
import { SandboxFrame } from "./SandboxFrame";
import {
	activeDesign,
	addElementContext,
	comments,
	designs,
	mode,
	openDesign,
	paneError,
	pendingComment,
	previewLink,
	recordFrameError,
	reloadNonce,
	revertToVersion,
	selectVersion,
	setMode,
	shownVersion,
	versions,
	viewport,
} from "./store";
import type { ExportFormat, PublishedLink, Viewport } from "./types";
import { VIEWPORT_WIDTHS } from "./types";
import { versionReason } from "./version-reason";

const VIEWPORTS: { id: Viewport; icon: IconName }[] = [
	{ id: "mobile", icon: "smartphone" },
	{ id: "tablet", icon: "tablet" },
	{ id: "desktop", icon: "monitor" },
];

/** The live files, in the list of versions. */
const LIVE = "live";

const EXPORTS: ExportFormat[] = ["html", "zip", "png", "pdf"];

function download(url: string): void {
	const link = document.createElement("a");
	link.href = url;
	link.download = "";
	link.rel = "noopener";
	document.body.appendChild(link);
	link.click();
	link.remove();
}

function focusComposer(): void {
	(document.getElementById("chatInput") as HTMLTextAreaElement | null)?.focus();
}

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
function DesignPicker() {
	const { t } = useTranslation("canvas");
	if (designs.value.length < 2) return null;
	const getMenu = (): { label: string; items: MenuItem[] } => ({
		label: t("designs"),
		items: designs.value.map((entry) => ({
			id: `design-${entry.id}`,
			label: entry.title,
			onSelect: () => void openDesign(entry.id),
		})),
	});
	return <MenuButton getMenu={getMenu} label={t("switchDesign")} icon="palette" />;
}

function VersionPicker() {
	const { t } = useTranslation("canvas");
	const design = activeDesign.value;
	const shown = shownVersion.value;
	if (!design) return null;
	return (
		<div className="canvas-toolbar__version">
			<DesignPicker />
			<div className="canvas-toolbar__select">
				<Select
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
			{shown !== null && shown !== design.currentVersion ? (
				<Button size="sm" icon="rewind" onClick={() => void revertToVersion(shown)}>
					{t("revertTo", { version: shown })}
				</Button>
			) : null}
		</div>
	);
}

export function DesignPreview() {
	const { t } = useTranslation("canvas");
	const frameRef = useRef<HTMLIFrameElement | null>(null);
	const commentRef = useRef<HTMLButtonElement>(null);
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
			paneError.value = error instanceof Error ? error.message : String(error);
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
						onSelect: () => download(exportUrl(design.id, format, shownVersion.value)),
					})),
				}
			: null;

	const publishMenu = (): { label: string; items: MenuItem[] } | null =>
		design && !busy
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

	const width = VIEWPORT_WIDTHS[viewport.value];

	return (
		<>
			<div className="canvas-toolbar">
				<VersionPicker />
				<Segmented
					label={t("viewport")}
					size="sm"
					value={viewport.value}
					onChange={(next) => (viewport.value = next)}
					options={VIEWPORTS.map((entry) => ({
						value: entry.id,
						label: t(`viewport_${entry.id}`),
						icon: entry.icon,
						iconOnly: true,
					}))}
				/>
				<fieldset className="canvas-toolbar__group" aria-label={t("tools")}>
					<Button
						variant="ghost"
						size="sm"
						icon="pointer"
						pressed={currentMode === "pick"}
						title={t("pickHint")}
						onClick={() => setMode("pick")}
					>
						{t("pick")}
					</Button>
					<Button
						ref={commentRef}
						variant="ghost"
						size="sm"
						icon="chat"
						pressed={currentMode === "comment"}
						title={t("commentHint")}
						onClick={() => setMode("comment")}
					>
						{t("comment")}
					</Button>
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
						aria-busy={busy}
					>
						{t(busy ? "publishing" : "publish")}
					</MenuButton>
				</Actions>
			</div>
			<div className="canvas-pane__body">
				{paneError.value ? (
					<Notice tone="error" onDismiss={() => (paneError.value = null)}>
						{paneError.value}
					</Notice>
				) : null}
				<div className="canvas-news" aria-live="polite">
					{published ? <PublishResult published={published} onClose={() => setPublished(null)} /> : null}
					{currentMode === "view" ? null : (
						<Notice tone="neutral" compact>
							{t(currentMode === "pick" ? "pickActive" : "commentActive")}
						</Notice>
					)}
				</div>
				<div className="canvas-stage">
					{link ? (
						<SandboxFrame
							key={frameKey ?? undefined}
							src={withHostHash(link.url)}
							title={t("frameTitle", { title: design?.title ?? "" })}
							className="canvas-frame"
							style={width ? { width: `${width}px` } : undefined}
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
					onLeave={() => commentRef.current?.focus()}
				/>
			</div>
		</>
	);
}
