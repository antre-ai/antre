// ── Logs page (Preact toolbar + imperative log area) ─────────

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { ButtonLink } from "../components/ui/Button";
import { Combobox } from "../components/ui/Combobox";
import { formatLogTime } from "../format";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import * as S from "../state";
import { drawLine, FilterBox, FilterInput, LinesPage, type LineTone, useLines } from "./logs/lines";

interface LogEntry {
	ts: string;
	level: string;
	target: string;
	message: string;
	fields?: Record<string, unknown>;
}

interface LogsStatusPayload {
	enabled_levels?: Record<string, boolean>;
}

const LEVELS = ["trace", "debug", "info", "warn", "error"];

const LEVEL_TONES: Record<string, LineTone> = { error: "error", warn: "warn", debug: "muted", trace: "muted" };

const paused = signal(false);
const levelFilter = signal("");
const targetFilter = signal("");
const searchFilter = signal("");
const entryCount = signal(0);
const debugEnabled = signal(false);
const traceEnabled = signal(false);

function drawEntry(entry: LogEntry): HTMLElement {
	const level = entry.level.toLowerCase();
	const fields = Object.entries(entry.fields ?? {}).map(([name, value]) => `${name}=${value}`);
	return drawLine(
		[
			{ part: "ts", text: formatLogTime(entry.ts) },
			{ part: "level", text: entry.level.toUpperCase().substring(0, 5), tone: LEVEL_TONES[level] },
			{ part: "target", text: entry.target },
			{ part: "msg", text: [entry.message, ...fields].join(" ") },
		],
		level === "error" || level === "warn" ? level : undefined,
	);
}

function updateEnabledLevels(status: LogsStatusPayload): void {
	const enabled = status.enabled_levels || {};
	traceEnabled.value = !!enabled.trace;
	debugEnabled.value = !!enabled.debug || traceEnabled.value;
	if (levelFilter.value === "trace" && !traceEnabled.value) levelFilter.value = "";
	if (levelFilter.value === "debug" && !debugEnabled.value) levelFilter.value = "";
}

function matchesFilter(entry: LogEntry): boolean {
	if (levelFilter.value && LEVELS.indexOf(entry.level.toLowerCase()) < LEVELS.indexOf(levelFilter.value)) return false;
	const target = targetFilter.value.trim();
	if (target && !entry.target.includes(target)) return false;
	const search = searchFilter.value.trim().toLowerCase();
	return !search || entry.message.toLowerCase().includes(search) || entry.target.toLowerCase().includes(search);
}

async function listEntries(): Promise<LogEntry[] | null> {
	const res = await sendRpc<{ entries?: LogEntry[] }>("logs.list", {
		level: levelFilter.value || undefined,
		target: targetFilter.value.trim() || undefined,
		search: searchFilter.value.trim() || undefined,
		limit: 500,
	});
	return res?.ok ? (res.payload?.entries ?? []) : null;
}

function LevelFilter(): VNode {
	const hidden = [!traceEnabled.value && "trace", !debugEnabled.value && "debug"];
	return (
		<FilterBox>
			<Combobox
				aria-label={t("logs:toolbar.level")}
				options={LEVELS.filter((level) => !hidden.includes(level)).map((level) => ({
					value: level,
					label: t(`logs:levels.${level}`),
				}))}
				value={levelFilter.value}
				onChange={(level: string) => {
					levelFilter.value = level;
				}}
				emptyLabel={t("logs:toolbar.allLevels")}
			/>
		</FilterBox>
	);
}

function LogsPage(): VNode {
	const lines = useLines({ draw: drawEntry, count: entryCount, paused });

	useEffect(() => {
		sendRpc<LogsStatusPayload>("logs.status", {})
			.then((res) => {
				if (res?.ok) updateEnabledLevels(res.payload || {});
			})
			.catch(() => undefined);
		S.setLogsEventHandler((event: unknown) => {
			const entry = event as LogEntry;
			if (!paused.value && matchesFilter(entry)) lines.append(entry);
		});
		return () => S.setLogsEventHandler(null);
	}, []);

	useEffect(() => {
		lines.reload(listEntries);
	}, [levelFilter.value, targetFilter.value, searchFilter.value]);

	return (
		<LinesPage
			title={t("settings:nav.items.logs")}
			lines={lines}
			areaId="logsArea"
			count={entryCount}
			paused={paused}
			filters={
				<>
					<LevelFilter />
					<FilterInput label={t("logs:toolbar.filterTarget")} filter={targetFilter} />
					<FilterInput label={t("common:actions.search")} filter={searchFilter} />
				</>
			}
			actions={
				<ButtonLink icon="download" href="/api/logs/download" download="antre-logs.jsonl">
					{t("logs:toolbar.download")}
				</ButtonLink>
			}
		/>
	);
}

let _logsContainer: HTMLElement | null = null;

export function initLogs(container: HTMLElement): void {
	_logsContainer = container;
	paused.value = false;
	levelFilter.value = "";
	targetFilter.value = "";
	searchFilter.value = "";
	entryCount.value = 0;
	debugEnabled.value = false;
	traceEnabled.value = false;
	render(<LogsPage />, container);
}

export function teardownLogs(): void {
	S.setLogsEventHandler(null);
	if (_logsContainer) render(null, _logsContainer);
	_logsContainer = null;
}
