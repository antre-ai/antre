// ── Design pane next to the chat: preview and artifact list ─

import { useEffect } from "preact/hooks";
import { MenuButton, type MenuItem } from "../../../components/ui/Menu";
import { useTranslation } from "../../../i18n";
import { ArtifactsList } from "./ArtifactsList";
import { sessionArtifacts, transcriptArtifacts } from "./artifacts";
import { DesignPreview } from "./DesignPreview";
import { FramePreview } from "./FramePreview";
import {
	activeDesign,
	closePane,
	designs,
	frameSubject,
	fullscreen,
	hasPreview,
	MIN_PANE_WIDTH,
	mode,
	openDesign,
	paneOpen,
	paneView,
	paneWidth,
	pendingComment,
	setPaneWidth,
	showArtifacts,
	togglePane,
} from "./store";

function ResizeHandle() {
	const { t } = useTranslation("canvas");
	const onPointerDown = (event: PointerEvent) => {
		event.preventDefault();
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const startX = event.clientX;
		const startWidth = paneWidth.value;
		const move = (moveEvent: PointerEvent) => setPaneWidth(startWidth + (startX - moveEvent.clientX));
		const up = () => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", up);
			handle.removeEventListener("pointercancel", up);
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", up);
		handle.addEventListener("pointercancel", up);
	};
	return (
		// biome-ignore lint/a11y/useSemanticElements: a draggable separator has no native element.
		<div
			role="separator"
			aria-orientation="vertical"
			aria-label={t("resize")}
			aria-valuemin={MIN_PANE_WIDTH}
			aria-valuenow={paneWidth.value}
			tabIndex={0}
			className="canvas-pane-handle"
			onPointerDown={onPointerDown}
			onKeyDown={(event) => {
				if (event.key === "ArrowLeft") setPaneWidth(paneWidth.value + 24);
				else if (event.key === "ArrowRight") setPaneWidth(paneWidth.value - 24);
				else return;
				event.preventDefault();
			}}
		/>
	);
}

function previewTitle(fallback: string): string {
	const subject = frameSubject.value;
	if (subject) return subject.title;
	return activeDesign.value?.title ?? fallback;
}

export function CanvasPane() {
	const { t } = useTranslation("canvas");

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || !fullscreen.value || mode.value !== "view" || pendingComment.value) return;
			event.preventDefault();
			fullscreen.value = false;
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);

	if (!paneOpen.value) return null;

	const view = paneView.value;
	const subject = frameSubject.value;
	const isFullscreen = fullscreen.value;
	const artifactCount = sessionArtifacts.value.length + transcriptArtifacts.value.length;

	const designMenu = (): { label: string; items: MenuItem[] } | null =>
		designs.value.length > 1
			? {
					label: t("designs"),
					items: designs.value.map((entry) => ({
						id: `design-${entry.id}`,
						label: entry.title,
						onSelect: () => void openDesign(entry.id),
					})),
				}
			: null;

	return (
		<aside
			className={`an-pane canvas-pane ${isFullscreen ? "canvas-pane--fullscreen" : ""}`}
			style={isFullscreen ? undefined : { width: `${paneWidth.value}px`, flexBasis: `${paneWidth.value}px` }}
			aria-label={t("paneLabel")}
			data-testid="canvas-pane"
		>
			{isFullscreen ? null : <ResizeHandle />}
			<div className="an-pane__tabs" role="tablist" aria-label={t("paneTabs")}>
				<button
					type="button"
					role="tab"
					aria-selected={view === "preview"}
					disabled={!hasPreview()}
					className={`an-pane__tab min-w-0 ${view === "preview" ? "is-active" : ""}`}
					onClick={() => (paneView.value = "preview")}
				>
					<span className={`an-i an-i--sm ${subject ? "an-i-eye" : "an-i-palette"}`} aria-hidden="true" />
					<span className="truncate" data-testid="canvas-title">
						{previewTitle(t("previewTab"))}
					</span>
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={view === "artifacts"}
					className={`an-pane__tab ${view === "artifacts" ? "is-active" : ""}`}
					onClick={showArtifacts}
				>
					<span className="an-i an-i-layers an-i--sm" aria-hidden="true" />
					{t("artifactsTab")}
					{artifactCount > 0 ? <span className="an-badge an-badge--outline">{artifactCount}</span> : null}
				</button>
				{view === "preview" && !subject && designs.value.length > 1 ? (
					<MenuButton
						bare
						getMenu={designMenu}
						label={t("switchDesign")}
						className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
					>
						<span className="an-i an-i-chevron-down an-i--sm" aria-hidden="true" />
					</MenuButton>
				) : null}
				<span className="an-grow" />
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
					aria-label={t(isFullscreen ? "exitFullscreen" : "fullscreen")}
					title={t(isFullscreen ? "exitFullscreen" : "fullscreen")}
					aria-pressed={isFullscreen}
					onClick={() => (fullscreen.value = !isFullscreen)}
				>
					<span className={`an-i an-i--sm ${isFullscreen ? "an-i-shrink" : "an-i-expand"}`} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
					aria-label={t("close")}
					title={t("close")}
					onClick={closePane}
				>
					<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
				</button>
			</div>
			{view === "artifacts" ? <ArtifactsList /> : subject ? <FramePreview subject={subject} /> : <DesignPreview />}
		</aside>
	);
}

/** Header button that opens or closes the pane; hidden until there is something to show. */
export function CanvasToggle() {
	const { t } = useTranslation("canvas");
	const hasArtifacts = sessionArtifacts.value.length > 0 || transcriptArtifacts.value.length > 0;
	if (!(hasArtifacts || designs.value.length > 0 || hasPreview())) return null;
	const open = paneOpen.value;
	return (
		<button
			type="button"
			className={`an-btn an-btn--ghost an-btn--sm an-btn--icon ${open ? "text-lake" : ""}`}
			aria-label={t("togglePane")}
			title={t("togglePane")}
			aria-pressed={open}
			data-testid="canvas-toggle"
			onClick={togglePane}
		>
			<span className="an-i an-i-pane" aria-hidden="true" />
		</button>
	);
}
