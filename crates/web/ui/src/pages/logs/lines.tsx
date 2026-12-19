// What the Logs and Network audit pages share: a toolbar over lines that keep coming.

import type { Signal } from "@preact/signals";
import type { ComponentChildren, RefObject, VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/Card";
import { SearchInput } from "../../components/ui/Input";
import { Page } from "../../components/ui/Page";
import { formatNumber } from "../../format";
import { t } from "../../i18n";

const MAX_LINES = 2000;
const BATCH_SIZE = 100;
const NEAR_BOTTOM_PX = 60;
const FILTER_AFTER_MS = 300;

export type LineTone = "ok" | "warn" | "error" | "muted" | "accent";

export interface LineCell {
	/** Its place in the line, as `logs-<part>` in work.css. */
	part: "ts" | "level" | "action" | "target" | "msg";
	text: string;
	tone?: LineTone;
}

/** One line. Built by hand: Preact would compare thousands of lines each time one comes. */
export function drawLine(cells: ReadonlyArray<LineCell>, tone?: "warn" | "error"): HTMLElement {
	const row = document.createElement("div");
	row.className = "logs-row";
	if (tone) row.dataset.tone = tone;
	for (const { part, text, tone: cellTone } of cells) {
		const cell = document.createElement("span");
		cell.className = `logs-${part}`;
		cell.textContent = text;
		if (cellTone) cell.dataset.tone = cellTone;
		if (part === "target") cell.title = text;
		row.appendChild(cell);
	}
	return row;
}

export interface Lines<Entry> {
	area: RefObject<HTMLElement | null>;
	append: (entry: Entry) => void;
	/** Empties the list, then shows what `load` finds, unless another call came since. */
	reload: (load: () => Promise<Entry[] | null>) => void;
	clear: () => void;
}

interface LinesOptions<Entry> {
	draw: (entry: Entry) => HTMLElement;
	count: Signal<number>;
	paused: Signal<boolean>;
}

export function useLines<Entry>({ draw, count, paused }: LinesOptions<Entry>): Lines<Entry> {
	const area = useRef<HTMLElement>(null);
	const lastLoad = useRef(0);

	function append(entry: Entry): void {
		const { current: box } = area;
		if (!box) return;
		box.appendChild(draw(entry));
		count.value++;
		while (box.childNodes.length > MAX_LINES) {
			box.firstChild?.remove();
			count.value--;
		}
		const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM_PX;
		if (atBottom && !paused.value) box.scrollTop = box.scrollHeight;
	}

	function clear(): void {
		if (area.current) area.current.textContent = "";
		count.value = 0;
	}

	/** By batches, so that a long answer does not freeze the page. */
	function drawFrom(entries: ReadonlyArray<Entry>, start: number, loadId: number): void {
		if (loadId !== lastLoad.current) return;
		const end = start + BATCH_SIZE;
		for (const entry of entries.slice(start, end)) append(entry);
		if (end < entries.length) requestAnimationFrame(() => drawFrom(entries, end, loadId));
		else if (area.current) area.current.scrollTop = area.current.scrollHeight;
	}

	function reload(load: () => Promise<Entry[] | null>): void {
		const loadId = ++lastLoad.current;
		clear();
		load().then((entries) => {
			if (entries) drawFrom(entries, 0, loadId);
		});
	}

	return { area, append, reload, clear };
}

/** The width of a filter: the same for all, and two on a line of a phone. */
export function FilterBox({ children }: { children: ComponentChildren }): VNode {
	return <div className="w-48 max-md:w-auto max-md:min-w-36 max-md:flex-1">{children}</div>;
}

interface FilterInputProps {
	label: string;
	filter: Signal<string>;
}

/** A filter the server applies: it waits for a pause in the typing. */
export function FilterInput({ label, filter }: FilterInputProps): VNode {
	const [typed, setTyped] = useState(filter.value);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	return (
		<FilterBox>
			<SearchInput
				label={label}
				value={typed}
				onInput={(value) => {
					setTyped(value);
					clearTimeout(timer.current);
					timer.current = setTimeout(() => {
						filter.value = value;
					}, FILTER_AFTER_MS);
				}}
			/>
		</FilterBox>
	);
}

interface LinesPageProps<Entry> {
	title: string;
	lines: Lines<Entry>;
	areaId: string;
	count: Signal<number>;
	paused: Signal<boolean>;
	filters: ComponentChildren;
	/** Buttons after Pause and Clear. */
	actions?: ComponentChildren;
}

export function LinesPage<Entry>({
	title,
	lines,
	areaId,
	count,
	paused,
	filters,
	actions,
}: LinesPageProps<Entry>): VNode {
	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
			<Page width="full" className="flex-[1_0_auto]">
				<PageHeader title={title} />
				<div className="flex min-w-0 flex-1 flex-col gap-3">
					<div className="flex flex-wrap items-center gap-2">
						{filters}
						<Button
							variant={paused.value ? "primary" : "neutral"}
							icon={paused.value ? "play" : "pause"}
							onClick={() => {
								paused.value = !paused.value;
							}}
						>
							{paused.value ? t("logs:toolbar.resume") : t("logs:toolbar.pause")}
						</Button>
						<Button icon="eraser" onClick={lines.clear}>
							{t("logs:toolbar.clear")}
						</Button>
						{actions}
						<span className="ml-auto text-xs text-ink-muted tabular-nums">
							{t("logs:toolbar.entries", { count: count.value, shown: formatNumber(count.value) })}
						</span>
					</div>
					<LinesArea id={areaId} label={title} area={lines.area} />
				</div>
			</Page>
		</div>
	);
}

/** Never given children: its lines are not Preact's, which would take them out. */
function LinesArea({ id, label, area }: { id: string; label: string; area: RefObject<HTMLElement | null> }): VNode {
	return (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: the region scrolls, which the keyboard must reach.
		<section ref={area} id={id} aria-label={label} tabIndex={0} className="logs-area" />
	);
}
