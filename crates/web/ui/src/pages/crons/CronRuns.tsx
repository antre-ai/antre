// What the jobs and the heartbeat have done.

import type { VNode } from "preact";
import { Badge, type Tone } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { Disclosure } from "../../components/ui/Disclosure";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatCompact, formatDateTime, formatDuration } from "../../format";
import { t } from "../../i18n";
import type { CronRun, LoadedRuns } from "./cron-store";

const STATUS_TONES: Record<string, Tone> = { ok: "ok", error: "error" };

export function RunStatusBadge({ status }: { status: string }): VNode {
	return (
		<Badge tone={STATUS_TONES[status] ?? "neutral"}>{t(`crons:runs.status.${status}`, { defaultValue: status })}</Badge>
	);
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

function runFacts({ durationMs, inputTokens, outputTokens }: CronRun): string {
	return [
		formatDuration(durationMs),
		inputTokens == null ? "" : t("crons:runs.tokensIn", { value: formatCompact(inputTokens) }),
		outputTokens == null ? "" : t("crons:runs.tokensOut", { value: formatCompact(outputTokens) }),
	]
		.filter(Boolean)
		.join(" · ");
}

function RunRow({ run }: { run: CronRun }): VNode {
	const error = run.error?.trim() ?? "";
	const [reason, ...trace] = error.split("\n");
	return (
		<ListRow
			title={<Moment at={run.startedAtMs} />}
			badges={<RunStatusBadge status={run.status} />}
			meta={runFacts(run)}
			error={reason}
		>
			{trace.length > 0 ? (
				<Disclosure label={t("common:labels.details")}>
					<CodeBlock label={t("common:labels.details")} text={error} wrap className="max-h-50" />
				</Disclosure>
			) : null}
		</ListRow>
	);
}

interface RunListProps extends LoadedRuns {
	label: string;
	onRetry: () => void;
}

export function RunList({ label, runs, error, onRetry }: RunListProps): VNode {
	if (error) {
		return (
			<Notice
				tone="error"
				actions={
					<Button size="sm" onClick={onRetry}>
						{t("common:actions.retry")}
					</Button>
				}
			>
				{error}
			</Notice>
		);
	}
	if (runs === null) return <Loading />;
	if (runs.length === 0) return <EmptyState icon="clock" title={t("crons:heartbeat.noRunsYet")} />;
	const newestFirst = [...runs].sort((one, other) => other.startedAtMs - one.startedAtMs);
	return (
		<List label={label}>
			{newestFirst.map((run) => (
				<RunRow key={run.startedAtMs} run={run} />
			))}
		</List>
	);
}
