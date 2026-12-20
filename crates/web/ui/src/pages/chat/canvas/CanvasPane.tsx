// ── Design pane: preview and artifact list ──────────────────

import { Segmented } from "../../../components/ui/Segmented";
import { useTranslation } from "../../../i18n";
import { ArtifactsList } from "./ArtifactsList";
import { sessionArtifacts, transcriptArtifacts } from "./artifacts";
import { DesignPreview } from "./DesignPreview";
import { FramePreview } from "./FramePreview";
import { activeDesign, frameSubject, hasPreview, mode, paneError, paneOpen, paneView } from "./store";
import { useEscape } from "./use-escape";

export function CanvasPane() {
	const { t } = useTranslation("canvas");

	useEscape(() => {
		// The list hides the notice that says what the key does.
		if (!paneOpen.value || mode.value === "view" || paneView.value !== "preview") return false;
		mode.value = "view";
		return true;
	});

	const view = paneView.value;
	const subject = frameSubject.value;
	const title = subject?.title ?? activeDesign.value?.title;
	const artifactCount = sessionArtifacts.value.length + transcriptArtifacts.value.length;

	return (
		<section className="canvas-pane" aria-label={t("paneLabel")} data-testid="canvas-pane">
			<div className="side-pane__bar">
				<Segmented
					size="sm"
					label={t("paneTabs")}
					value={view}
					onChange={(next) => (paneView.value = next)}
					options={[
						{
							value: "preview",
							label: t("previewTab"),
							disabled: !(hasPreview() || paneError.value || view === "preview"),
						},
						{
							value: "artifacts",
							label: artifactCount ? t("artifactsCount", { number: artifactCount }) : t("artifactsTab"),
						},
					]}
				/>
				{view === "preview" && title ? (
					<span className="side-pane__title" data-testid="canvas-title">
						{title}
					</span>
				) : null}
			</div>
			{view === "artifacts" ? <ArtifactsList /> : subject ? <FramePreview subject={subject} /> : <DesignPreview />}
		</section>
	);
}
