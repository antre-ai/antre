// ── Design pane next to the chat: preview and artifact list ─

import { useEffect } from "preact/hooks";
import { classNames } from "../../../components/ui/class-names";
import { IconButton } from "../../../components/ui/IconButton";
import { ResizeHandle } from "../../../components/ui/ResizeHandle";
import { TabBar, TabPanel } from "../../../components/ui/Tabs";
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
	paneOpen,
	paneView,
	paneWidth,
	pendingComment,
	savePaneWidth,
	showArtifacts,
	togglePane,
} from "./store";

const TABS_ID = "canvas-pane";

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
			<div className="canvas-pane__bar">
				<TabBar
					size="sm"
					idBase={TABS_ID}
					label={t("paneTabs")}
					active={view}
					onChange={showView}
					tabs={[
						{
							id: "preview",
							label: previewTitle(t("previewTab")),
							icon: subject ? "eye" : "palette",
							disabled: !hasPreview(),
						},
						{ id: "artifacts", label: t("artifactsTab"), icon: "layers", count: artifactCount || undefined },
					]}
					tabAttributes={(id): object => (id === "preview" ? { "data-testid": "canvas-title" } : {})}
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
			icon="pane"
			label={t("togglePane")}
			pressed={paneOpen.value}
			testId="canvas-toggle"
			onClick={togglePane}
		/>
	);
}
