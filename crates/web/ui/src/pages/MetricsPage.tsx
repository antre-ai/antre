// ── Monitoring page ────────────────────────────────────────────────
// Displays metrics in a dashboard format with time-series charts
// showing historical usage patterns. Uses WebSocket for live updates.

import { signal } from "@preact/signals";
import { type ComponentChildren, render, toChildArray, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import uPlot from "uplot";
import { Badge } from "../components/ui/Badge";
import { Card, PageHeader } from "../components/ui/Card";
import { CodeBlock } from "../components/ui/CodeBlock";
import { CopyField } from "../components/ui/CopyButton";
import { RetryNotice } from "../components/ui/Failures";
import { Stat } from "../components/ui/KeyValue";
import { Notice } from "../components/ui/Notice";
import { Page, Section } from "../components/ui/Page";
import { Segmented } from "../components/ui/Segmented";
import { EmptyState, Loading } from "../components/ui/States";
import { type Column, Table } from "../components/ui/Table";
import { type Tab, TabBar, TabPanel } from "../components/ui/Tabs";
import { onEvent } from "../events";
import {
	formatBytes,
	formatCompact,
	formatDate,
	formatDateTime,
	formatDuration,
	formatNumber,
	formatTicks,
	formatTime,
} from "../format";
import { t } from "../i18n";
import { fetchAnswer, fetchOrThrow, reasonOf, responseReason } from "../refusal";
import { registerMovedPage } from "../router";
import { routes, settingsPath } from "../routes";
import { connected } from "../signals";
import * as S from "../state";

// ── Types ────────────────────────────────────────────────────────

interface MetricsCategories {
	llm?: {
		completions_total?: number;
		input_tokens?: number;
		output_tokens?: number;
		cache_read_tokens?: number;
		cache_write_tokens?: number;
		errors?: number;
		by_provider?: Record<string, ProviderStats>;
	};
	http?: { total?: number };
	tools?: { total?: number; errors?: number; active?: number };
	mcp?: { total?: number; errors?: number; active?: number };
	system?: { uptime_seconds?: number; connected_clients?: number; active_sessions?: number };
}

interface ProviderStats {
	completions?: number;
	input_tokens?: number;
	output_tokens?: number;
	errors?: number;
}

interface MetricsSnapshot {
	categories?: MetricsCategories;
}

interface HistoryPoint {
	timestamp: number;
	llm_input_tokens?: number;
	llm_output_tokens?: number;
	http_requests?: number;
	llm_completions?: number;
	ws_active?: number;
	active_sessions?: number;
	tool_executions?: number;
	mcp_calls?: number;
	process_memory_bytes?: number;
	local_llama_cpp_bytes?: number;
	by_provider?: Record<string, { input_tokens?: number; output_tokens?: number }>;
	[key: string]: unknown;
}

interface ChartSeries {
	label: string;
	color?: string;
	fill?: boolean;
}

type MonitoringTab = "overview" | "charts" | "insights";
type ChartRange = "5m" | "1h" | "24h" | "7d";
type InsightsRange = "7" | "30" | "90";

interface TimeRange {
	label: () => string;
	seconds: number;
	maxPoints: number;
}

// ── Signals ──────────────────────────────────────────────────────

const metricsData = signal<MetricsSnapshot | null>(null);
const historyPoints = signal<HistoryPoint[]>([]);
const loading = signal(true);
const disabled = signal(false);
/** Why the figures, or the points of the charts, could not be read. The live updates can bring them later. */
const metricsRefusal = signal<string | null>(null);
const historyRefusal = signal<string | null>(null);
const asking = signal(false);
let unsubscribe: (() => void) | null = null;
let _monitoringContainer: HTMLElement | null = null;

// Time range options (in seconds)
const TIME_RANGES: Record<ChartRange, TimeRange> = {
	"5m": { label: () => t("metrics:timeRange.fiveMin"), seconds: 5 * 60, maxPoints: 30 },
	"1h": { label: () => t("metrics:timeRange.oneHour"), seconds: 60 * 60, maxPoints: 360 },
	"24h": { label: () => t("metrics:timeRange.twentyFourHours"), seconds: 24 * 60 * 60, maxPoints: 1440 },
	"7d": { label: () => t("metrics:timeRange.sevenDays"), seconds: 7 * 24 * 60 * 60, maxPoints: 2016 },
};

async function fetchMetrics(): Promise<void> {
	try {
		const response = await fetchAnswer("/api/metrics");
		if (response.status === 503) {
			disabled.value = true;
			loading.value = false;
			return;
		}
		if (!response.ok) throw new Error(await responseReason(response));
		metricsData.value = await response.json();
		metricsRefusal.value = null;
		disabled.value = false;
		loading.value = false;
	} catch (refusal) {
		metricsRefusal.value = reasonOf(refusal);
	}
}

async function fetchHistory(): Promise<void> {
	try {
		const response = await fetchAnswer("/api/metrics/history");
		// Turned off, which the page says already.
		if (response.status === 503) return;
		if (!response.ok) throw new Error(await responseReason(response));
		const { points } = await response.json();
		if (points) historyPoints.value = points;
		historyRefusal.value = null;
	} catch (refusal) {
		historyRefusal.value = reasonOf(refusal);
	}
}

async function readAll(): Promise<void> {
	asking.value = true;
	await Promise.all([fetchMetrics(), fetchHistory()]);
	asking.value = false;
}

function subscribeToMetrics(): void {
	// Subscribe to live metrics updates via WebSocket
	unsubscribe = onEvent("metrics.update", (payload: unknown) => {
		const p = payload as { snapshot?: MetricsSnapshot; point?: HistoryPoint };
		if (p.snapshot) {
			metricsData.value = p.snapshot;
		}
		if (p.point) {
			// Add new point to history, keeping max points based on longest time range
			const maxPoints = TIME_RANGES["7d"].maxPoints;
			let points = [...historyPoints.value, p.point];
			if (points.length > maxPoints) {
				points = points.slice(points.length - maxPoints);
			}
			historyPoints.value = points;
		}
		loading.value = false;
		disabled.value = false;
	});
}

function formatCount(value: number | undefined | null): string {
	return formatCompact(value) || "—";
}

function formatMemoryBytes(bytes: number | undefined | null): string {
	if (bytes === undefined || bytes === null || bytes <= 0) return "\u2014";
	return formatBytes(bytes);
}

function formatUptime(seconds: number | undefined | null): string {
	return seconds ? formatDuration(seconds * 1000) : "\u2014";
}

function errorsDetail(count: number | undefined): string | undefined {
	return count ? t("metrics:errorsCount", { count }) : undefined;
}

/** Whether new figures come by themselves. */
function LiveBadge(): VNode {
	if (connected.value) {
		return (
			<Badge dot tone="ok">
				{t("metrics:live")}
			</Badge>
		);
	}
	return (
		<Badge dot tone={S.hasConnected ? "warn" : "neutral"}>
			{S.hasConnected ? t("common:status.disconnected") : t("common:status.connecting")}
		</Badge>
	);
}

/** Figures side by side: two on a phone, four on a wide screen, or all of them when there are five. */
function Figures({ children }: { children: ComponentChildren }): VNode {
	const five = toChildArray(children).length === 5;
	const columns = five ? "max-lg:[&>:last-child]:col-span-2 lg:grid-cols-5" : "md:grid-cols-4";
	return <div className={`grid grid-cols-2 gap-3 ${columns}`}>{children}</div>;
}

// Chart colors come from the theme tokens so they follow light and dark.
const chartTokens = {
	primary: "--lake",
	secondary: "--state-info",
	tertiary: "--code-number",
	error: "--state-error",
	muted: "--ink-muted",
} as const;
type ChartColorKey = keyof typeof chartTokens;

function chartColor(key: ChartColorKey): string {
	return getCssVar(chartTokens[key], "currentColor");
}

// Get CSS variable or fallback
function getCssVar(name: string, fallback: string): string {
	if (typeof document === "undefined") return fallback;
	const style = getComputedStyle(document.documentElement);
	return style.getPropertyValue(name).trim() || fallback;
}

const MINUTE_SECONDS = 60;
const DAY_SECONDS = 86_400;

/** The steps the time axis may take: its labels have no seconds. */
const TIME_STEPS = [1, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880].map((minutes) => minutes * MINUTE_SECONDS);

/** "14:05", with the day under the first one of each day. */
function timeLabels(_chart: uPlot, times: number[], _axis: number, _space: number, step: number): string[] {
	let shownDay = "";
	return times.map((seconds) => {
		const when = seconds * 1000;
		const day = formatDate(when, { day: "numeric", month: "short" });
		if (step >= DAY_SECONDS) return day;
		const isNewDay = day !== shownDay;
		shownDay = day;
		return isNewDay ? `${formatTime(when)}\n${day}` : formatTime(when);
	});
}

/** How wide the hour is in the language of the page: "03:15 AM" needs twice the room of "03:15". */
function timeWidth({ ctx }: uPlot): number {
	return textWidth(ctx, [formatTime(new Date(2026, 11, 28, 22, 58))]);
}

/** The steps of an axis that counts things: there is no half session. */
const COUNT_STEPS = Array.from({ length: 13 }, (_, power) => [1, 2, 5].map((step) => step * 10 ** power)).flat();

const AXIS_FONT = "11px system-ui";
const AXIS_WIDTH = 50;
/** uPlot's mark, and the space after the text. */
const AXIS_MARGIN = 15;

function textWidth(ctx: CanvasRenderingContext2D, labels: string[]): number {
	ctx.save();
	ctx.font = AXIS_FONT;
	const widths = labels.map((label) => ctx.measureText(label).width);
	ctx.restore();
	return Math.ceil(Math.max(0, ...widths));
}

/** uPlot keeps 50 px for the figures, and cuts a longer one. */
function axisWidth({ ctx }: uPlot, labels: string[] | null): number {
	return Math.max(AXIS_WIDTH - AXIS_MARGIN, textWidth(ctx, labels ?? [])) + AXIS_MARGIN;
}

function TimeSeriesChart({
	title,
	data,
	series,
	measure,
	height = 220,
}: {
	title: string;
	data: (number | null)[][];
	series: ChartSeries[];
	/** Its figures are not a count: they can fall between two whole numbers. */
	measure?: boolean;
	height?: number;
}): VNode {
	const containerRef = useRef<HTMLDivElement>(null);
	const chartRef = useRef<uPlot | null>(null);

	useEffect(() => {
		if (!(containerRef.current && data) || data.length === 0 || !data[0] || data[0].length === 0) return;

		// uPlot options
		const opts: uPlot.Options = {
			width: containerRef.current.offsetWidth,
			height: height,
			// An hour under the right end of the line is centred on it: half of it goes past the chart.
			padding: [12, (chart) => Math.ceil(timeWidth(chart) / 2) + 2, 0, 0],
			cursor: {
				show: true,
				drag: { x: false, y: false },
			},
			legend: {
				show: true,
				live: true,
			},
			scales: {
				x: { time: true },
			},
			axes: [
				{
					stroke: getCssVar("--ink-muted", "currentColor"),
					grid: { stroke: getCssVar("--line", "currentColor"), width: 1 },
					ticks: { stroke: getCssVar("--line", "currentColor"), width: 1 },
					font: AXIS_FONT,
					incrs: TIME_STEPS,
					space: (chart) => timeWidth(chart) + AXIS_MARGIN,
					values: timeLabels,
				},
				{
					stroke: getCssVar("--ink-muted", "currentColor"),
					grid: { stroke: getCssVar("--line", "currentColor"), width: 1 },
					ticks: { stroke: getCssVar("--line", "currentColor"), width: 1 },
					font: AXIS_FONT,
					size: axisWidth,
					values: (_chart, ticks) => formatTicks(ticks),
					...(measure ? {} : { incrs: COUNT_STEPS }),
				},
			],
			series: [
				{
					label: t("metrics:series.time"),
					value: (_chart, seconds: number | null) => formatDateTime(seconds === null ? null : seconds * 1000) || "—",
				},
				...series.map((s, i) => ({
					label: s.label,
					value: (_chart: uPlot, count: number | null) => formatNumber(count) || "—",
					stroke: s.color || providerColor(i),
					width: 2,
					fill: s.fill ? `${s.color}20` : undefined,
				})),
			],
		};

		// Destroy previous chart
		if (chartRef.current) {
			chartRef.current.destroy();
		}

		// Create new chart
		chartRef.current = new uPlot(opts, data as uPlot.AlignedData, containerRef.current);

		// Handle resize
		const resizeObserver = new ResizeObserver(() => {
			if (chartRef.current && containerRef.current) {
				chartRef.current.setSize({
					width: containerRef.current.offsetWidth,
					height: height,
				});
			}
		});
		resizeObserver.observe(containerRef.current);

		return () => {
			resizeObserver.disconnect();
			if (chartRef.current) {
				chartRef.current.destroy();
				chartRef.current = null;
			}
		};
	}, [data, series, measure, height]);

	// Update data without destroying chart
	useEffect(() => {
		if (chartRef.current && data && data.length > 0 && data[0] && data[0].length > 0) {
			chartRef.current.setData(data as uPlot.AlignedData);
		}
	}, [data]);

	return (
		<Card title={title}>
			<div ref={containerRef} className="w-full" />
		</Card>
	);
}

function filterPointsByTimeRange(points: HistoryPoint[], rangeKey: ChartRange): HistoryPoint[] {
	if (!points || points.length === 0) return [];

	const range = TIME_RANGES[rangeKey];
	const now = Date.now();
	const cutoff = now - range.seconds * 1000;

	return points.filter((p) => p.timestamp >= cutoff);
}

function prepareChartData(points: HistoryPoint[], fields: string[]): (number | null)[][] | null {
	if (!points || points.length === 0) {
		return null;
	}

	// uPlot expects data as array of arrays: [[timestamps], [series1], [series2], ...]
	const timestamps = points.map((p) => p.timestamp / 1000); // Convert to seconds
	const seriesData = fields.map((field) => points.map((p) => (p[field] as number) ?? 0));

	return [timestamps, ...seriesData];
}

function prepareMemoryChart(points: HistoryPoint[]): { data: (number | null)[][]; series: ChartSeries[] } | null {
	if (!points || points.length === 0) {
		return null;
	}

	const mib = 1024 * 1024;
	const timestamps = points.map((p) => p.timestamp / 1000);
	const processMemory = points.map((p) => (p.process_memory_bytes || 0) / mib);
	const hasLocalLlama = points.some((p) => ((p.local_llama_cpp_bytes as number) || 0) > 0);

	const data: (number | null)[][] = [timestamps, processMemory];
	const series: ChartSeries[] = [{ label: t("metrics:series.processMemory"), color: chartColor("error") }];

	if (hasLocalLlama) {
		data.push(points.map((p) => ((p.local_llama_cpp_bytes as number) || 0) / mib));
		series.push({ label: t("metrics:series.localLlamaCpp"), color: chartColor("primary") });
	}

	return { data, series };
}

// Get unique provider names from history points
function getProviders(points: HistoryPoint[]): string[] {
	const providers = new Set<string>();
	for (const p of points) {
		if (p.by_provider) {
			for (const name of Object.keys(p.by_provider)) {
				providers.add(name);
			}
		}
	}
	return Array.from(providers).sort();
}

// Prepare per-provider chart data for a specific metric (input_tokens, output_tokens, etc.)
function prepareProviderChartData(
	points: HistoryPoint[],
	providers: string[],
	metric: string,
): (number | null)[][] | null {
	if (!points || points.length === 0 || providers.length === 0) {
		return null;
	}

	const timestamps = points.map((p) => p.timestamp / 1000);
	const seriesData = providers.map((provider) =>
		points.map((p) => {
			const providerData = p.by_provider?.[provider];
			return (providerData as Record<string, number> | undefined)?.[metric] ?? 0;
		}),
	);

	return [timestamps, ...seriesData];
}

// Distinct series colors for providers, taken from the theme tokens.
const providerColorTokens = [
	"--lake",
	"--state-info",
	"--code-number",
	"--state-error",
	"--code-type",
	"--state-ok",
	"--code-string",
	"--state-warn",
];

function providerColor(index: number): string {
	return getCssVar(providerColorTokens[index % providerColorTokens.length], "currentColor");
}

function MetricsGrid({
	categories,
	latestPoint,
}: {
	categories?: MetricsCategories;
	latestPoint?: HistoryPoint;
}): VNode | null {
	if (!categories) return null;

	const { llm, http, tools, mcp, system } = categories;
	const processMemory = latestPoint?.process_memory_bytes || 0;

	// Check if there's any meaningful data
	const hasData =
		(system?.uptime_seconds ?? 0) > 0 ||
		(http?.total ?? 0) > 0 ||
		(llm?.completions_total ?? 0) > 0 ||
		(tools?.total ?? 0) > 0 ||
		processMemory > 0;

	if (!hasData) {
		return (
			<EmptyState icon="activity" title={t("metrics:noActivityTitle")}>
				{t("metrics:noActivityDescription")}
			</EmptyState>
		);
	}

	return (
		<>
			<Section title={t("metrics:sections.system")}>
				<Figures>
					<Stat label={t("metrics:cards.uptime")} value={formatUptime(system?.uptime_seconds)} />
					<Stat label={t("metrics:cards.connectedClients")} value={formatCount(system?.connected_clients)} />
					<Stat label={t("metrics:cards.activeSessions")} value={formatCount(system?.active_sessions)} />
					<Stat label={t("metrics:cards.httpRequests")} value={formatCount(http?.total)} />
					<Stat label={t("metrics:cards.processMemory")} value={formatMemoryBytes(processMemory)} />
				</Figures>
			</Section>
			<Section title={t("metrics:sections.llmUsage")}>
				<Figures>
					<Stat
						label={t("metrics:cards.completions")}
						value={formatCount(llm?.completions_total)}
						detail={errorsDetail(llm?.errors)}
					/>
					<Stat label={t("metrics:cards.inputTokens")} value={formatCount(llm?.input_tokens)} />
					<Stat label={t("metrics:cards.outputTokens")} value={formatCount(llm?.output_tokens)} />
					<Stat
						label={t("metrics:cards.cacheTokens")}
						value={formatCount((llm?.cache_read_tokens || 0) + (llm?.cache_write_tokens || 0))}
						detail={
							llm?.cache_read_tokens ? t("metrics:cacheRead", { value: formatCount(llm.cache_read_tokens) }) : undefined
						}
					/>
				</Figures>
			</Section>
			<Section title={t("metrics:sections.toolsMcp")}>
				<Figures>
					<Stat
						label={t("metrics:cards.toolExecutions")}
						value={formatCount(tools?.total)}
						detail={errorsDetail(tools?.errors)}
					/>
					<Stat label={t("metrics:cards.toolsActive")} value={formatCount(tools?.active)} />
					<Stat
						label={t("metrics:cards.mcpToolCalls")}
						value={formatCount(mcp?.total)}
						detail={errorsDetail(mcp?.errors)}
					/>
					<Stat label={t("metrics:cards.mcpServers")} value={formatCount(mcp?.active)} />
				</Figures>
			</Section>
		</>
	);
}

function ChartsSection({
	points,
	timeRange,
	onTimeRangeChange,
}: {
	points: HistoryPoint[];
	timeRange: ChartRange;
	onTimeRangeChange: (range: ChartRange) => void;
}): VNode {
	const filteredPoints = filterPointsByTimeRange(points, timeRange);
	return (
		<>
			<Segmented
				label={t("metrics:timeRange.label")}
				size="sm"
				className="self-start"
				value={timeRange}
				onChange={onTimeRangeChange}
				options={Object.entries(TIME_RANGES).map(([key, range]) => ({
					value: key as ChartRange,
					label: range.label(),
				}))}
			/>
			{historyRefusal.value ? (
				<RetryNotice title={t("metrics:historyFailed")} retrying={asking.value} onRetry={() => void readAll()}>
					{historyRefusal.value}
				</RetryNotice>
			) : null}
			{filteredPoints.length < 2 ? (
				historyRefusal.value ? null : (
					<EmptyState icon="graph" title={t("metrics:collectingTitle")}>
						{t("metrics:collectingDescription")}
					</EmptyState>
				)
			) : (
				<Charts points={filteredPoints} />
			)}
		</>
	);
}

function Charts({ points }: { points: HistoryPoint[] }): VNode {
	// Prepare chart data
	const tokenData = prepareChartData(points, ["llm_input_tokens", "llm_output_tokens"]);
	const requestData = prepareChartData(points, ["http_requests", "llm_completions"]);
	const connectionsData = prepareChartData(points, ["ws_active", "active_sessions"]);
	const toolsData = prepareChartData(points, ["tool_executions", "mcp_calls"]);
	const memoryChart = prepareMemoryChart(points);

	// Prepare per-provider charts
	const providers = getProviders(points);
	const providerInputData = prepareProviderChartData(points, providers, "input_tokens");
	const providerOutputData = prepareProviderChartData(points, providers, "output_tokens");
	const providerSeries = providers.map((name, i) => ({
		label: name,
		color: providerColor(i),
	}));

	return (
		<div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
			{tokenData && (
				<TimeSeriesChart
					title={t("metrics:charts.tokenUsageTotal")}
					data={tokenData}
					series={[
						{ label: t("metrics:series.inputTokens"), color: chartColor("primary") },
						{ label: t("metrics:series.outputTokens"), color: chartColor("secondary") },
					]}
				/>
			)}
			{providerInputData && providers.length > 0 && (
				<TimeSeriesChart
					title={t("metrics:charts.inputTokensByProvider")}
					data={providerInputData}
					series={providerSeries}
				/>
			)}
			{providerOutputData && providers.length > 0 && (
				<TimeSeriesChart
					title={t("metrics:charts.outputTokensByProvider")}
					data={providerOutputData}
					series={providerSeries}
				/>
			)}
			{requestData && (
				<TimeSeriesChart
					title={t("metrics:charts.requests")}
					data={requestData}
					series={[
						{ label: t("metrics:series.httpRequests"), color: chartColor("tertiary") },
						{ label: t("metrics:series.llmCompletions"), color: chartColor("primary") },
					]}
				/>
			)}
			{connectionsData && (
				<TimeSeriesChart
					title={t("metrics:charts.connections")}
					data={connectionsData}
					series={[
						{ label: t("metrics:series.wsActive"), color: chartColor("secondary") },
						{ label: t("metrics:series.activeSessions"), color: chartColor("tertiary") },
					]}
				/>
			)}
			{memoryChart && (
				<TimeSeriesChart
					measure
					title={t("metrics:charts.memoryUsage")}
					data={memoryChart.data}
					series={memoryChart.series}
				/>
			)}
			{toolsData && (
				<TimeSeriesChart
					title={t("metrics:charts.toolActivity")}
					data={toolsData}
					series={[
						{ label: t("metrics:series.toolExecutions"), color: chartColor("primary") },
						{ label: t("metrics:series.mcpCalls"), color: chartColor("secondary") },
					]}
				/>
			)}
		</div>
	);
}

/** A column of figures of `ProviderTable`. */
function countColumn<Row>(id: string, header: string, read: (row: Row) => number | undefined): Column<Row> {
	return { id, header, align: "end", cell: (row) => formatCount(read(row)) };
}

type NamedStats = ProviderStats & { name: string };

function ProviderTable({ byProvider }: { byProvider?: Record<string, ProviderStats> }): VNode | null {
	const rows = Object.entries(byProvider ?? {}).map(([name, stats]) => ({ ...stats, name }));
	if (rows.length === 0) return null;
	const columns: Column<NamedStats>[] = [
		{ id: "provider", header: t("metrics:table.provider"), card: "title", cell: (row) => row.name },
		countColumn("completions", t("metrics:table.completions"), (row) => row.completions),
		countColumn("input", t("metrics:table.inputTokens"), (row) => row.input_tokens),
		countColumn("output", t("metrics:table.outputTokens"), (row) => row.output_tokens),
		{
			id: "errors",
			header: t("metrics:table.errors"),
			align: "end",
			cell: (row) => <span className={row.errors ? "text-state-error" : undefined}>{formatCount(row.errors)}</span>,
		},
	];
	return (
		<Section title={t("metrics:sections.byProvider")}>
			<Table
				label={t("metrics:sections.byProvider")}
				columns={columns}
				rows={rows}
				rowKey={(row) => row.name}
				stackOnPhone
			/>
		</Section>
	);
}

function PrometheusEndpoint(): VNode {
	return (
		<Section title={t("metrics:sections.prometheus")} hint={t("metrics:prometheusDescription")}>
			<CopyField
				className="max-w-160"
				label={t("metrics:sections.prometheus")}
				value={`${window.location.origin}/metrics`}
			/>
		</Section>
	);
}

// ── Insights tab ────────────────────────────────────────────────

interface InsightsData {
	days: number;
	completions: number;
	input_tokens: number;
	output_tokens: number;
	total_tokens: number;
	errors: number;
	tool_executions: number;
	tool_errors: number;
	by_provider: Record<string, { input_tokens: number; output_tokens: number; completions: number }>;
	data_points: number;
	span_hours: number;
}

function insightsRanges(): { label: string; value: InsightsRange }[] {
	return [
		{ label: t("metrics:timeRange.sevenDays"), value: "7" },
		{ label: t("metrics:timeRange.thirtyDays"), value: "30" },
		{ label: t("metrics:timeRange.ninetyDays"), value: "90" },
	];
}

function InsightsTab(): VNode {
	const [data, setData] = useState<InsightsData | null>(null);
	const [insightsDays, setInsightsDays] = useState<InsightsRange>("30");
	const [insightsLoading, setInsightsLoading] = useState(true);
	const [failure, setFailure] = useState<string | null>(null);
	const lastRequest = useRef(0);

	/** The answer for a long period can come after the one for a shorter period that was asked later. */
	async function load(): Promise<void> {
		const request = ++lastRequest.current;
		setInsightsLoading(true);
		let answer: InsightsData | null = null;
		let refusal: string | null = null;
		try {
			const response = await fetchOrThrow(`/api/metrics/insights?days=${insightsDays}`);
			answer = await response.json();
		} catch (cause) {
			refusal = reasonOf(cause);
		}
		if (request !== lastRequest.current) return;
		setData(answer);
		setFailure(refusal);
		setInsightsLoading(false);
	}

	useEffect(() => {
		load();
	}, [insightsDays]);

	return (
		<>
			<Segmented
				label={t("metrics:timeRange.label")}
				size="sm"
				className="self-start"
				value={insightsDays}
				onChange={setInsightsDays}
				options={insightsRanges()}
			/>
			<div className="flex flex-col gap-8">
				{failure ? (
					<RetryNotice title={t("metrics:insights.loadFailed")} retrying={insightsLoading} onRetry={load}>
						{failure}
					</RetryNotice>
				) : insightsLoading ? (
					<Loading block label={t("metrics:insights.loading")} />
				) : data && data.data_points > 0 ? (
					<Insights data={data} />
				) : (
					<EmptyState icon="graph" title={t("metrics:insights.empty")}>
						{t("metrics:insights.emptyHint")}
					</EmptyState>
				)}
			</div>
		</>
	);
}

type InsightsRow = InsightsData["by_provider"][string] & { name: string };

function Insights({ data }: { data: InsightsData }): VNode {
	const total = (row: InsightsRow): number => row.input_tokens + row.output_tokens;
	const providers = Object.entries(data.by_provider)
		.map(([name, stats]) => ({ ...stats, name }))
		.sort((one, other) => total(other) - total(one));
	const completionsPerHour = data.span_hours > 0 ? formatNumber(data.completions / data.span_hours) : "\u2014";
	const columns: Column<InsightsRow>[] = [
		{ id: "provider", header: t("metrics:table.provider"), card: "title", cell: (row) => row.name },
		countColumn("completions", t("metrics:cards.completions"), (row) => row.completions),
		countColumn("input", t("metrics:cards.inputTokens"), (row) => row.input_tokens),
		countColumn("output", t("metrics:cards.outputTokens"), (row) => row.output_tokens),
		countColumn("total", t("metrics:insights.total"), total),
	];
	return (
		<>
			<Figures>
				<Stat label={t("metrics:series.llmCompletions")} value={formatCount(data.completions)} />
				<Stat label={t("metrics:insights.totalTokens")} value={formatCount(data.total_tokens)} />
				<Stat label={t("metrics:cards.inputTokens")} value={formatCount(data.input_tokens)} />
				<Stat label={t("metrics:cards.outputTokens")} value={formatCount(data.output_tokens)} />
				<Stat label={t("metrics:insights.completionsPerHour")} value={completionsPerHour} />
				<Stat
					label={t("metrics:insights.llmErrors")}
					value={formatCount(data.errors)}
					tone={data.errors > 0 ? "error" : undefined}
				/>
				<Stat label={t("metrics:cards.toolExecutions")} value={formatCount(data.tool_executions)} />
				<Stat
					label={t("metrics:insights.toolErrors")}
					value={formatCount(data.tool_errors)}
					tone={data.tool_errors > 0 ? "error" : undefined}
				/>
			</Figures>
			{providers.length > 0 ? (
				<Section title={t("metrics:insights.byProvider")}>
					<Table
						label={t("metrics:insights.byProvider")}
						columns={columns}
						rows={providers}
						rowKey={(row) => row.name}
						stackOnPhone
					/>
				</Section>
			) : null}
			<p className="text-xs text-ink-muted">
				{t("metrics:insights.basedOn", { points: formatCount(data.data_points), hours: formatNumber(data.span_hours) })}
			</p>
		</>
	);
}

function MonitoringPage({ initialTab }: { initialTab: MonitoringTab }): VNode {
	const [activeTab, setActiveTab] = useState(initialTab);
	const [timeRange, setTimeRange] = useState<ChartRange>("1h");

	function handleTabChange(tab: MonitoringTab): void {
		setActiveTab(tab);
		const path = settingsPath(tab === "overview" ? "monitoring" : `monitoring/${tab}`);
		if (window.location.pathname !== path) history.pushState(null, "", path);
	}

	useEffect(() => {
		void readAll();

		// Subscribe to live updates
		subscribeToMetrics();

		return () => {
			if (unsubscribe) {
				unsubscribe();
				unsubscribe = null;
			}
		};
	}, []);

	const tabs: Tab<MonitoringTab>[] = [
		{ id: "overview", label: t("metrics:tabs.overview") },
		{ id: "charts", label: t("metrics:tabs.charts") },
		{ id: "insights", label: t("metrics:insights.tab") },
	];
	const ready = !(loading.value || disabled.value);
	return (
		<Page scrolls>
			<PageHeader title={t("metrics:title")} actions={ready ? <LiveBadge /> : undefined} />
			{loading.value && metricsRefusal.value ? (
				<RetryNotice title={t("metrics:loadFailed")} retrying={asking.value} onRetry={() => void readAll()}>
					{metricsRefusal.value}
				</RetryNotice>
			) : loading.value ? (
				<Loading block label={t("metrics:loadingMetrics")} />
			) : null}
			{disabled.value && !loading.value ? (
				<>
					<Notice tone="neutral" title={t("metrics:metricsDisabled")}>
						<p>{t("metrics:metricsDisabledHint")}</p>
						<CodeBlock label="antre.toml" text={"[metrics]\nenabled = true"} className="mt-2" />
					</Notice>
					<PrometheusEndpoint />
				</>
			) : null}
			{ready ? (
				<>
					<TabBar
						label={t("metrics:title")}
						idBase="monitoring"
						tabs={tabs}
						active={activeTab}
						onChange={handleTabChange}
					/>
					<TabPanel idBase="monitoring" tab={activeTab} className="flex flex-col gap-8">
						{activeTab === "overview" ? (
							<>
								<MetricsGrid
									categories={metricsData.value?.categories}
									latestPoint={historyPoints.value[historyPoints.value.length - 1]}
								/>
								<ProviderTable byProvider={metricsData.value?.categories?.llm?.by_provider} />
								<PrometheusEndpoint />
							</>
						) : null}
						{activeTab === "charts" ? (
							<ChartsSection points={historyPoints.value} timeRange={timeRange} onTimeRangeChange={setTimeRange} />
						) : null}
						{activeTab === "insights" ? <InsightsTab /> : null}
					</TabPanel>
				</>
			) : null}
		</Page>
	);
}

/** `tab` is what follows the address of the page: "charts" for `/settings/monitoring/charts`. */
export function initMonitoring(container: HTMLElement, tab?: string | null): void {
	_monitoringContainer = container;
	const initialTab = tab === "charts" || tab === "insights" ? tab : "overview";
	render(<MonitoringPage initialTab={initialTab} />, container);
}

export function teardownMonitoring(): void {
	if (unsubscribe) {
		unsubscribe();
		unsubscribe = null;
	}
	metricsData.value = null;
	historyPoints.value = [];
	loading.value = true;
	disabled.value = false;
	metricsRefusal.value = null;
	historyRefusal.value = null;
	if (_monitoringContainer) render(null, _monitoringContainer);
	_monitoringContainer = null;
}

registerMovedPage(routes.monitoring!, "monitoring");
