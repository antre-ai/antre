// ── Cards that answer /mode, /rollback and /insights ─────────

import type { VNode } from "preact";
import { KeyValue } from "../../components/ui/KeyValue";
import { List, ListRow } from "../../components/ui/List";
import { Table } from "../../components/ui/Table";
import { formatCompact, formatNumber } from "../../format";
import { useTranslation } from "../../i18n";
import { activeSession } from "../../stores/session-store";
import { addThreadCard, Facts, Note, ThreadCard } from "./thread-card";

export interface ModeChoice {
	id: string;
	name: string;
	description: string;
}

interface ModesCardProps<Mode extends ModeChoice> {
	modes: Mode[];
	onSelect: (mode: Mode) => void;
}

function ModesCard<Mode extends ModeChoice>({ modes, onSelect }: ModesCardProps<Mode>): VNode {
	const { t } = useTranslation("chat");
	const session = activeSession.value;
	void session?.dataVersion.value;
	const title = t("agents:page.modes");
	return (
		<ThreadCard icon="sliders" title={title} meta={t("slash.modeHelp")} flush>
			<List label={title}>
				{modes.map((mode, index) => (
					<ListRow
						key={mode.id}
						title={`${index + 1}. ${mode.name}`}
						badges={<span className="an-mono text-xs text-ink-muted">{mode.id}</span>}
						meta={mode.description}
						selected={session?.mode_id === mode.id}
						onSelect={() => onSelect(mode)}
					/>
				))}
			</List>
		</ThreadCard>
	);
}

export function addModesCard<Mode extends ModeChoice>(modes: Mode[], onSelect: (mode: Mode) => void): void {
	addThreadCard(<ModesCard modes={modes} onSelect={onSelect} />);
}

export interface RollbackTurn {
	runId: string;
	createdAt: number;
	paths: string[];
	checkpointCount: number;
}

const SHOWN_FILES = 3;

function basename(path: string): string {
	return path.split("/").pop() || path;
}

function RollbackCard({ turns, nowSeconds }: { turns: RollbackTurn[]; nowSeconds: number }): VNode {
	const { t } = useTranslation("chat");
	const age = (epochSeconds: number): string => {
		const seconds = Math.max(0, Math.round(nowSeconds - epochSeconds));
		if (seconds < 60) return t("slash.agoS", { count: seconds });
		if (seconds < 3600) return t("slash.agoM", { count: Math.floor(seconds / 60) });
		if (seconds < 86400) return t("slash.agoH", { count: Math.floor(seconds / 3600) });
		return t("slash.agoD", { count: Math.floor(seconds / 86400) });
	};
	const files = (paths: string[]): string => {
		const names = paths.map(basename);
		if (names.length <= SHOWN_FILES) return names.join(", ");
		return t("slash.moreFiles", { names: names.slice(0, 2).join(", "), count: names.length - 2 });
	};
	const title = t("slash.recentTurns");
	return (
		<ThreadCard icon="rewind" title={title} meta={t("slash.rollbackHelp")} flush>
			<List label={title}>
				{turns.map((turn, index) => (
					<ListRow
						key={turn.runId}
						title={`${index + 1}. ${age(turn.createdAt)}`}
						meta={files(turn.paths)}
						trailing={t("slash.fileCount", { count: turn.paths.length })}
					/>
				))}
			</List>
		</ThreadCard>
	);
}

export function addRollbackCard(turns: RollbackTurn[]): void {
	addThreadCard(<RollbackCard turns={turns} nowSeconds={Date.now() / 1000} />);
}

interface ProviderInsights {
	input_tokens: number;
	output_tokens: number;
	completions: number;
}

export interface Insights extends ProviderInsights {
	days: number;
	total_tokens: number;
	errors: number;
	tool_executions: number;
	tool_errors: number;
	by_provider: Record<string, ProviderInsights>;
	data_points: number;
	span_hours: number;
}

function InsightsCard({ data }: { data: Insights }): VNode {
	const { t } = useTranslation("chat");
	const facts = [
		{ label: t("slash.completions"), value: formatCompact(data.completions) },
		{ label: t("slash.totalTokens"), value: formatCompact(data.total_tokens) },
		{ label: t("slash.inputTokens"), value: formatCompact(data.input_tokens) },
		{ label: t("slash.outputTokens"), value: formatCompact(data.output_tokens) },
		{ label: t("slash.llmErrors"), value: formatCompact(data.errors) },
		{ label: t("slash.toolExecutions"), value: formatCompact(data.tool_executions) },
	];
	if (data.span_hours > 0) {
		facts.push({ label: t("slash.perHour"), value: formatNumber(data.completions / data.span_hours) });
	}
	const providers = Object.entries(data.by_provider ?? {})
		.map(([name, stats]) => ({
			name,
			completions: stats.completions,
			tokens: stats.input_tokens + stats.output_tokens,
		}))
		.sort((one, other) => other.tokens - one.tokens);
	return (
		<ThreadCard icon="activity" title={t("slash.insightsTitle", { count: data.days })}>
			<KeyValue items={facts} />
			{providers.length > 0 ? (
				<Facts title={t("slash.byProvider")}>
					<Table
						label={t("slash.byProvider")}
						columns={[
							{ id: "provider", header: t("slash.provider"), cell: (row) => row.name },
							{
								id: "completions",
								header: t("slash.completionsCol"),
								cell: (row) => formatCompact(row.completions),
								align: "end",
							},
							{ id: "tokens", header: t("slash.tokens"), cell: (row) => formatCompact(row.tokens), align: "end" },
						]}
						rows={providers}
						rowKey={(row) => row.name}
					/>
				</Facts>
			) : null}
			<Note>
				{t("slash.dataPoints", { points: formatCompact(data.data_points), hours: formatNumber(data.span_hours) })}
			</Note>
		</ThreadCard>
	);
}

export function addInsightsCard(data: Insights): void {
	addThreadCard(<InsightsCard data={data} />);
}
