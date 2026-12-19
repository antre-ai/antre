// ── 3D model viewer: orbit, zoom, pan, reset, wireframe ─────

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Notice";
import { Loading } from "../components/ui/States";
import { useTranslation } from "../i18n";
import { modelFormat, rawUrl, resolveResource } from "./formats";
import type { ModelScene } from "./scene";

interface ModelViewerProps {
	sessionKey: string;
	/** Workspace-relative or absolute path inside the workspace. */
	path: string;
	/** Smaller toolbar for chat cards. */
	compact?: boolean;
	/** Buttons after its own, shown whether the model could be read or not. */
	actions?: ComponentChildren;
}

type LoadState = { kind: "loading" } | { kind: "ready"; triangles: number } | { kind: "error"; message: string };

function isDark(): boolean {
	return document.documentElement.getAttribute("data-theme") === "dark";
}

async function fetchModel(sessionKey: string, path: string): Promise<ArrayBuffer> {
	const response = await fetch(rawUrl(sessionKey, path), { credentials: "same-origin" });
	if (!response.ok) throw new Error((await response.text()) || `HTTP ${response.status}`);
	return response.arrayBuffer();
}

export function ModelViewer({ sessionKey, path, compact = false, actions }: ModelViewerProps) {
	const { t } = useTranslation("panes");
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const sceneRef = useRef<ModelScene | null>(null);
	const [state, setState] = useState<LoadState>({ kind: "loading" });
	const [wireframe, setWireframe] = useState(false);

	useEffect(() => {
		const canvas = canvasRef.current;
		const format = modelFormat(path);
		if (!(canvas && format)) return;
		let cancelled = false;
		let observer: ResizeObserver | null = null;
		let themeObserver: MutationObserver | null = null;
		Promise.all([fetchModel(sessionKey, path), import("./scene")])
			.then(async ([bytes, module]) => {
				if (cancelled) return;
				const scene = await module.createScene({
					canvas,
					bytes,
					format,
					dark: isDark(),
					resolveUrl: (url) => resolveResource(sessionKey, path, url),
				});
				if (cancelled) {
					scene.dispose();
					return;
				}
				sceneRef.current = scene;
				const fit = () => scene.resize(canvas.clientWidth, canvas.clientHeight);
				fit();
				observer = new ResizeObserver(fit);
				observer.observe(canvas);
				themeObserver = new MutationObserver(() => scene.setDark(isDark()));
				themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
				setState({ kind: "ready", triangles: scene.triangles });
			})
			.catch((reason: unknown) => {
				if (!cancelled) setState({ kind: "error", message: reason instanceof Error ? reason.message : String(reason) });
			});
		return () => {
			cancelled = true;
			observer?.disconnect();
			themeObserver?.disconnect();
			sceneRef.current?.dispose();
			sceneRef.current = null;
		};
	}, [sessionKey, path]);

	const toggleWireframe = () => {
		const next = !wireframe;
		setWireframe(next);
		sceneRef.current?.setWireframe(next);
	};

	return (
		<div
			className={`model-viewer${compact ? " model-viewer--compact" : ""}`}
			data-testid="model-viewer"
			data-state={state.kind}
		>
			<div className="model-viewer__view">
				<canvas
					ref={canvasRef}
					className="model-viewer__canvas"
					hidden={state.kind === "error"}
					aria-label={t("model.canvas", { name: path.split("/").pop() ?? path })}
				/>
				{state.kind === "loading" ? (
					<div className="model-viewer__status">
						<Loading label={t("model.loading")} />
					</div>
				) : null}
				{state.kind === "error" ? (
					<div className="model-viewer__status">
						<Notice tone="error">{t("model.failed", { message: state.message })}</Notice>
					</div>
				) : null}
			</div>
			{state.kind === "ready" || actions ? (
				<div className="model-viewer__toolbar">
					{state.kind === "ready" ? (
						<>
							<Button variant="ghost" size="sm" onClick={() => sceneRef.current?.resetView()}>
								{t("model.resetView")}
							</Button>
							<Button variant="ghost" size="sm" pressed={wireframe} onClick={toggleWireframe}>
								{t("model.wireframe")}
							</Button>
						</>
					) : null}
					{actions}
					{state.kind === "ready" ? (
						<span className="model-viewer__meta">{t("model.triangles", { count: state.triangles })}</span>
					) : null}
				</div>
			) : null}
		</div>
	);
}
