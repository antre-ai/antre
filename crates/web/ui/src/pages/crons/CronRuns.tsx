// What the jobs and the heartbeat have done.

import type { VNode } from "preact";
import { Badge, type Tone } from "../../components/ui/Badge";
import { List, ListRow } from "../../components/ui/List";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatCompact, formatDateTime, formatDuration } from "../../format";
import { t } from "../../i18n";
import type { CronRun } from "./cron-store";

const STATUS_TONES: Record<string, Tone> = { ok: "ok", error: "error" };

export function RunStatusBadge({ status }: { status: string }): VNode {
	return <Badge tone={STATUS_TONES[status] ?? "neutral"}>{status}</Badge>;
}

/** A moment, as "5 minutes ago": `time-format.ts` writes it and keeps it fresh. */
export function Moment({ at }: { at: number }): VNode {
	// By key: that text does not follow a new `at`.
	return (
		<time key={at} data-epoch-ms={at}>
			{formatDateTime(at)}
		</time>
	);
}

function tokensText(run: CronRun): string {
	const parts: string[] = [];
	if (run.inputTokens != null) parts.push(`${formatCompact(run.inputTokens)} in`);
	if (run.outputTokens != null) parts.push(`${formatCompact(run.outputTokens)} out`);
	return parts.join(" / ");
}

interface RunListProps {
	label: string;
	/** Null while they load. */
	runs: CronRun[] | null;
}

export function RunList({ label, runs }: RunListProps): VNode {
	if (runs === null) return <Loading />;
	if (runs.length === 0) return <EmptyState icon="clock" title={t("crons:heartbeat.noRunsYet")} />;
	return (
		<List label={label}>
			{runs.map((run) => (
				<ListRow
					key={run.startedAtMs}
					title={<Moment at={run.startedAtMs} />}
					badges={<RunStatusBadge status={run.status} />}
					meta={[formatDuration(run.durationMs), tokensText(run)].filter(Boolean).join(" · ")}
					error={run.error}
				/>
			))}
		</List>
	);
}
