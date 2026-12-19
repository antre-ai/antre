// ── Resizable sidebar ───────────────────────────────────────
//
// The width is kept per browser and applied through `--sidebar-width`; the
// collapsed rail and the phone drawer keep their own sizes.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { readStored, writeStored } from "./browser-storage";
import { ResizeHandle } from "./components/ui/ResizeHandle";
import { renderInto } from "./components/ui/render";
import { useTranslation } from "./i18n";

const WIDTH_KEY = "antre-sidebar-width";
const DEFAULT_WIDTH = 264;
const MIN_WIDTH = 200;
const MAX_WIDTH = 480;

function storedWidth(): number {
	const width = Number(readStored(WIDTH_KEY));
	if (!(Number.isFinite(width) && width > 0)) return DEFAULT_WIDTH;
	return Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));
}

function applyWidth(width: number): void {
	document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
}

function SidebarHandle({ initialWidth }: { initialWidth: number }): VNode {
	const { t } = useTranslation("common");
	const [width, setWidth] = useState(initialWidth);
	return (
		<div className="app-sidebar-handle">
			<ResizeHandle
				side="right"
				label={t("sidebar.resize")}
				width={width}
				min={MIN_WIDTH}
				max={MAX_WIDTH}
				defaultWidth={DEFAULT_WIDTH}
				onResize={(next) => {
					setWidth(next);
					applyWidth(next);
				}}
				onResized={(next) => writeStored(WIDTH_KEY, String(next))}
			/>
		</div>
	);
}

export function initSidebarResize(): void {
	const panel = document.getElementById("sessionsPanel");
	if (!panel) return;
	const width = storedWidth();
	applyWidth(width);
	renderInto(panel, <SidebarHandle initialWidth={width} />);
}
