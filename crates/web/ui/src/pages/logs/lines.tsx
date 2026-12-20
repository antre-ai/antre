// What the Logs and Network audit pages share: a toolbar over lines that keep coming.

import { type ReadonlySignal, type Signal, useSignal } from "@preact/signals";
import type { ComponentChildren, RefObject, VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/Card";
import { RetryNotice } from "../../components/ui/Failures";
import { SearchInput } from "../../components/ui/Input";
import { Page } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatNumber } from "../../format";
import { t } from "../../i18n";
import { reasonOf } from "../../refusal";
import type { RpcResponse } from "../../types";

const MAX_LINES = 2000;
const BATCH_SIZE = 100;
const NEAR_BOTTOM_PX = 60;
const FILTER_AFTER_MS = 300;

export type LineTone = "ok" | "info" | "warn" | "error" | "muted" | "accent";

export interface LineCell {
	/** Its place in the line, as `logs-<part>` in work.css. */
	part: "ts" | "level" | "action" | "target" | "msg";
	text: string;
	tone?: LineTone;
}

/** A long module path goes to the next line between two names, not inside one. */
function breakable(path: string): (string | HTMLElement)[] {
	const pieces = path.split(/(::|_)/);
	return pieces.flatMap((piece, index) => (index % 2 ? [piece, document.createElement("wbr")] : [piece]));
}

/** One line. Built by hand: Preact would compare thousands of lines each time one comes. */
export function drawLine(cells: ReadonlyArray<LineCell>, tone?: "warn" | "error"): HTMLElement {
	const row = document.createElement("div");
	row.className = "logs-row";
	if (tone) row.dataset.tone = tone;
	for (const { part, text, tone: cellTone } of cells) {
		const cell = document.createElement("span");
		cell.className = `logs-${part}`;
		if (part === "target") cell.append(...breakable(text));
		else cell.textContent = text;
		if (cellTone) cell.dataset.tone = cellTone;
		row.appendChild(cell);
	}
	return row;
}

type LinesState = "loading" | "ready" | "cleared";

export interface Lines<Entry> {
	area: RefObject<HTMLElement | null>;
	state: ReadonlySignal<LinesState>;
	count: ReadonlySignal<number>;
	paused: ReadonlySignal<boolean>;
	/** How many lines came since the pause. */
	waiting: ReadonlySignal<number>;
	/** A line that has just come: drawn at once, or on `resume` while paused. */
	receive: (entry: Entry) => void;
	/** Why the lines could not be read. It stays while they are asked for again. */
	failure: ReadonlySignal<string>;
	/** Replaces the lines by what `load` finds, unless another call came since. */
	reload: (load: () => Promise<RpcResponse<{ entries?: Entry[] }>>) => void;
	clear: () => void;
	pause: () => void;
	resume: () => void;
}

export function useLines<Entry>(draw: (entry: Entry) => HTMLElement): Lines<Entry> {
	const area = useRef<HTMLElement>(null);
	const held = useRef<Entry[]>([]);
	const lastLoad = useRef(0);
	const state = useSignal<LinesState>("loading");
	const failure = useSignal("");
	const count = useSignal(0);
	const paused = useSignal(false);
	const waiting = useSignal(0);

	function add(entries: ReadonlyArray<Entry>): void {
		const { current: box } = area;
		if (!box) return;
		const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM_PX;
		box.append(...entries.map(draw));
		while (box.childNodes.length > MAX_LINES) box.firstChild?.remove();
		count.value = box.childNodes.length;
		if (atBottom && !paused.value) box.scrollTop = box.scrollHeight;
	}

	function hold(entries: Entry[]): void {
		held.current = entries;
		waiting.value = entries.length;
	}

	function empty(): void {
		hold([]);
		if (area.current) area.current.textContent = "";
		count.value = 0;
	}

	function receive(entry: Entry): void {
		if (paused.value) hold([...held.current, entry].slice(-MAX_LINES));
		else add([entry]);
	}

	/** By batches, so that a long answer does not freeze the page. */
	function drawFrom(entries: ReadonlyArray<Entry>, start: number, loadId: number): void {
		if (loadId !== lastLoad.current) return;
		const end = start + BATCH_SIZE;
		add(entries.slice(start, end));
		if (end < entries.length) requestAnimationFrame(() => drawFrom(entries, end, loadId));
		else if (area.current) area.current.scrollTop = area.current.scrollHeight;
	}

	async function reload(load: () => Promise<RpcResponse<{ entries?: Entry[] }>>): Promise<void> {
		const loadId = ++lastLoad.current;
		state.value = "loading";
		const answer = await load();
		if (loadId !== lastLoad.current) return;
		empty();
		failure.value = answer.ok ? "" : reasonOf(answer.error);
		state.value = "ready";
		if (answer.ok) drawFrom(answer.payload?.entries ?? [], 0, loadId);
	}

	return {
		area,
		state,
		failure,
		count,
		paused,
		waiting,
		receive,
		reload,
		clear: () => {
			lastLoad.current++;
			state.value = "cleared";
			failure.value = "";
			empty();
		},
		pause: () => {
			paused.value = true;
		},
		resume: () => {
			paused.value = false;
			add(held.current);
			hold([]);
		},
	};
}

/** On a phone: a line of its own, room for a short text, or the whole of the text that a list shows. */
const PHONE_WIDTHS = {
	wide: "max-md:basis-full",
	short: "max-md:w-auto max-md:min-w-42",
	list: "max-md:w-auto max-md:min-w-max",
};

interface FilterBoxProps {
	phone: keyof typeof PHONE_WIDTHS;
	children: ComponentChildren;
}

export function FilterBox({ phone, children }: FilterBoxProps): VNode {
	return <div className={`w-48 max-md:flex-1 ${PHONE_WIDTHS[phone]}`}>{children}</div>;
}

interface FilterInputProps {
	label: string;
	filter: Signal<string>;
	wide?: boolean;
}

/** A filter the server applies: it waits for a pause in the typing. */
export function FilterInput({ label, filter, wide }: FilterInputProps): VNode {
	/** What is typed and not applied yet. */
	const [draft, setDraft] = useState<string | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	return (
		<FilterBox phone={wide ? "wide" : "short"}>
			<SearchInput
				label={label}
				value={draft ?? filter.value}
				onInput={(value) => {
					setDraft(value);
					clearTimeout(timer.current);
					timer.current = setTimeout(() => {
						filter.value = value;
						setDraft(null);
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
	filters: ComponentChildren;
	/** Buttons after Pause and Clear. */
	actions?: ComponentChildren;
	/** What the lines are, for who has not seen one yet. */
	about: string;
	/** Given while a filter is on. */
	onClearFilters?: () => void;
	onRetry: () => void;
}

export function LinesPage<Entry>({
	title,
	lines,
	areaId,
	filters,
	actions,
	about,
	onClearFilters,
	onRetry,
}: LinesPageProps<Entry>): VNode {
	const { state, count, paused, failure } = lines;
	return (
		<Page scrolls width="full">
			<PageHeader title={title} />
			<div className="flex min-w-0 flex-1 flex-col gap-2">
				<div className="flex flex-wrap items-center gap-2">
					{filters}
					{paused.value ? (
						<Button variant="primary" icon="play" onClick={lines.resume}>
							{t("logs:toolbar.resume")}
						</Button>
					) : (
						<Button icon="pause" onClick={lines.pause}>
							{t("logs:toolbar.pause")}
						</Button>
					)}
					<Button icon="eraser" onClick={lines.clear}>
						{t("logs:toolbar.clear")}
					</Button>
					{actions}
				</div>
				<LinesCount lines={lines} />
				<div className="flex min-w-0 flex-[1_0_auto] flex-col gap-2">
					{failure.value ? (
						<RetryNotice title={t("logs:loadFailed")} retrying={state.value === "loading"} onRetry={onRetry}>
							{failure.value}
						</RetryNotice>
					) : null}
					<div className="relative flex min-w-0 flex-[1_0_auto] flex-col">
						<LinesArea id={areaId} label={title} area={lines.area} />
						{count.value || failure.value ? null : (
							<div className="absolute inset-0 grid place-items-center overflow-y-auto">
								{state.value === "loading" ? (
									<Loading block />
								) : (
									<NoLines about={about} onClearFilters={state.value === "cleared" ? undefined : onClearFilters} />
								)}
							</div>
						)}
					</div>
				</div>
			</div>
		</Page>
	);
}

/** On its own line, so that nothing moves when the pause begins or ends. */
function LinesCount<Entry>({ lines: { state, count, paused, waiting } }: { lines: Lines<Entry> }): VNode {
	const known = count.value > 0 || state.value !== "loading";
	return (
		<div className="flex min-h-5 items-center gap-2 text-xs text-ink-muted tabular-nums">
			{known ? (
				<span>{t("logs:toolbar.entries", { count: count.value, shown: formatNumber(count.value) })}</span>
			) : null}
			{paused.value ? (
				<Badge tone="warn" size="sm">
					{waiting.value
						? t("logs:toolbar.pausedWith", { count: waiting.value, shown: formatNumber(waiting.value) })
						: t("logs:toolbar.paused")}
				</Badge>
			) : null}
		</div>
	);
}

function NoLines({ about, onClearFilters }: Pick<LinesPageProps<unknown>, "about" | "onClearFilters">): VNode {
	if (!onClearFilters) {
		return (
			<EmptyState icon="file" title={t("logs:empty.title")}>
				{about}
			</EmptyState>
		);
	}
	return (
		<EmptyState
			icon="search"
			title={t("logs:empty.noMatch")}
			action={<Button onClick={onClearFilters}>{t("logs:empty.clearFilters")}</Button>}
		/>
	);
}

/** Never given children: its lines are not Preact's, which would take them out. */
function LinesArea({ id, label, area }: { id: string; label: string; area: RefObject<HTMLElement | null> }): VNode {
	return (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: the region scrolls, which the keyboard must reach.
		<section ref={area} id={id} aria-label={label} tabIndex={0} className="logs-area" />
	);
}
