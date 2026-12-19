// ── Design pane next to the chat: preview and artifact list ─

import type { ComponentProps } from "preact";
import { useRef } from "preact/hooks";
import { classNames } from "../../../components/ui/class-names";
import { useNarrow } from "../../../components/ui/hooks";
import { IconButton } from "../../../components/ui/IconButton";
import { ResizeHandle } from "../../../components/ui/ResizeHandle";
import { TabBar, TabPanel } from "../../../components/ui/Tabs";
import { tipAttributes } from "../../../components/ui/Tooltip";
import { useTranslation } from "../../../i18n";
import { ArtifactsList } from "./ArtifactsList";
import { sessionArtifacts, transcriptArtifacts } from "./artifacts";
import { DesignPreview } from "./DesignPreview";
import { FramePreview } from "./FramePreview";
import {
	activeDesign,
	closePane,
	DEFAULT_PANE_WIDTH,
	designs,
	frameSubject,
	fullscreen,
	hasPreview,
	MIN_PANE_WIDTH,
	maxPaneWidth,
	mode,
	type PaneView,
	paneError,
	paneOpen,
	paneView,
	paneWidth,
	savePaneWidth,
	showArtifacts,
	togglePane,
} from "./store";
import { useEscape } from "./use-escape";

const TABS_ID = "canvas-pane";

/** Under this width of the pane, a long title would push the other tab out of sight. */
const NARROW_PX = 390;
const NARROW_TITLE_PX = 120;

function previewTitle(fallback: string): string {
	const subject = frameSubject.value;
	if (subject) return subject.title;
	return activeDesign.value?.title ?? fallback;
}

export function CanvasPane() {
	const { t } = useTranslation("canvas");
	const barRef = useRef<HTMLDivElement>(null);
	const narrow = useNarrow(barRef, NARROW_PX);

	useEscape(() => {
		if (!paneOpen.value) return false;
		// Another tab hides the notice that says what the key does.
		if (mode.value !== "view" && paneView.value === "preview") mode.value = "view";
		else if (fullscreen.value) fullscreen.value = false;
		else return false;
		return true;
	});

	if (!paneOpen.value) return null;

	const view = paneView.value;
	const subject = frameSubject.value;
	const isFullscreen = fullscreen.value;
	const title = previewTitle(t("previewTab"));
	const artifactCount = sessionArtifacts.value.length + transcriptArtifacts.value.length;

	const titleAttributes = (id: PaneView): ComponentProps<"div"> & { "data-testid"?: string } => {
		if (id !== "preview") return {};
		return {
			"data-testid": "canvas-title",
			style: narrow ? { maxWidth: `${NARROW_TITLE_PX}px` } : undefined,
			...tipAttributes(title, title),
		};
	};

	const showView = (next: PaneView) => {
		if (next === "artifacts") showArtifacts();
		else paneView.value = next;
	};

	return (
		<aside
			className={classNames("canvas-pane", isFullscreen && "canvas-pane--fullscreen")}
			style={{ width: `${paneWidth.value}px` }}
			aria-label={t("paneLabel")}
			data-testid="canvas-pane"
		>
			{isFullscreen ? null : (
				<ResizeHandle
					label={t("resize")}
					side="left"
					width={paneWidth.value}
					min={MIN_PANE_WIDTH}
					max={maxPaneWidth()}
					defaultWidth={DEFAULT_PANE_WIDTH}
					onResize={(width) => (paneWidth.value = width)}
					onResized={savePaneWidth}
				/>
			)}
			<div ref={barRef} className="canvas-pane__bar">
				<TabBar
					size="sm"
					idBase={TABS_ID}
					label={t("paneTabs")}
					active={view}
					onChange={showView}
					tabs={[
						{
							id: "preview",
							label: title,
							icon: subject ? "eye" : "palette",
							disabled: !(hasPreview() || paneError.value),
						},
						{ id: "artifacts", label: t("artifactsTab"), icon: "layers", count: artifactCount || undefined },
					]}
					tabAttributes={titleAttributes}
				/>
				<div className="canvas-pane__tools">
					{/* On a phone the pane already fills the screen. */}
					<div className="hidden md:block">
						<IconButton
							icon={isFullscreen ? "shrink" : "expand"}
							label={t(isFullscreen ? "exitFullscreen" : "fullscreen")}
							onClick={() => (fullscreen.value = !isFullscreen)}
						/>
					</div>
					<IconButton icon="x" label={t("close")} onClick={closePane} />
				</div>
			</div>
			<TabPanel idBase={TABS_ID} tab={view} className="canvas-pane__panel">
				{view === "artifacts" ? <ArtifactsList /> : subject ? <FramePreview subject={subject} /> : <DesignPreview />}
			</TabPanel>
		</aside>
	);
}

/** Header button that opens or closes the pane; hidden until there is something to show. */
export function CanvasToggle() {
	const { t } = useTranslation("canvas");
	const hasArtifacts = sessionArtifacts.value.length > 0 || transcriptArtifacts.value.length > 0;
	if (!(hasArtifacts || designs.value.length > 0 || hasPreview())) return null;
	return (
		<IconButton
			icon="palette"
			label={t("togglePane")}
			pressed={paneOpen.value}
			testId="canvas-toggle"
			onClick={togglePane}
		/>
	);
}
