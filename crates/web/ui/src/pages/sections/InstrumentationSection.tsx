// ── Instrumentation section ─────────────────────────────────
//
// One page for every tracing backend, because they are all fed from a single
// instrumentation pass in the agent runtime. The page is deliberately explicit
// about the fact that Langfuse and the APM backends receive *different* data:
// that asymmetry is the design, not an accident, and an operator who does not
// know about it will either send prompts somewhere they should not, or wonder
// why their Datadog spans look empty.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions, Card } from "../../components/ui/Card";
import { Disclosure } from "../../components/ui/Disclosure";
import { RetryNotice } from "../../components/ui/Failures";
import { KeyValue, type KeyValueItem } from "../../components/ui/KeyValue";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { Loading } from "../../components/ui/States";
import { formatDateTime, formatList, formatNumber } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { reasonOf } from "../../refusal";
import { connected } from "../../signals";
import { rerender } from "./_shared";

type ContentMode = "full" | "metadata_only" | "none";

interface SkippedBackend {
	name: string;
	reason: string;
}

interface LangfuseConfig {
	enabled: boolean;
	host: string;
	public_key: string;
	secret_key_set: boolean;
	capture_input: boolean;
	capture_output: boolean;
	capture_tool_io: boolean;
}

interface OtlpConfig {
	enabled: boolean;
	endpoint: string;
	content: ContentMode;
	emit_user_id: boolean;
}

interface DatadogConfig {
	enabled: boolean;
	endpoint: string;
	service: string;
	api_key_set: boolean;
	content: ContentMode;
}

interface InstrumentationConfig {
	enabled: boolean;
	environment: string;
	sample_rate: number;
	queue_capacity: number;
	langfuse: LangfuseConfig;
	otlp: OtlpConfig;
	datadog: DatadogConfig;
}

interface InstrumentationStatus {
	active: boolean;
	backends: string[];
	skipped: SkippedBackend[];
	delivery: DeliveryStats[];
	config: InstrumentationConfig;
}

interface DeliveryStats {
	name: string;
	accepted: number;
	dropped_queue_full: number;
	dropped_failed: number;
	delivered: number;
	retries: number;
	last_success_at: string | null;
	last_error: string | null;
	last_error_at: string | null;
}

interface TestResult {
	ok: boolean;
	error?: string;
}

const CONTENT_LABEL_KEYS: Record<ContentMode, string> = {
	full: "settings:instrumentation.contentFull",
	metadata_only: "settings:instrumentation.contentMetadata",
	none: "settings:instrumentation.contentNone",
};

/** A value with what it means under it. */
function explained(value: string, hint: string): VNode {
	return (
		<span>
			{value}
			<span className="block text-caption text-ink-muted">{hint}</span>
		</span>
	);
}

function deliveryLabel(name: string): string {
	if (name === "langfuse") return t("settings:instrumentation.langfuseTraces");
	if (name === "langfuse-scores") return t("settings:instrumentation.langfuseScores");
	if (name === "otlp") return "OpenTelemetry";
	if (name === "datadog") return "Datadog";
	return name;
}

function formatDeliveryTime(value?: string | null): string {
	if (!value) return t("settings:instrumentation.never");
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : formatDateTime(parsed);
}

function deliveryItems(delivery: DeliveryStats[]): KeyValueItem[] {
	if (delivery.length === 0) {
		return [{ label: t("settings:instrumentation.delivery"), value: t("settings:instrumentation.noExporters") }];
	}
	return delivery.map((stats) => {
		const failures = t("settings:instrumentation.failures", {
			drops: formatNumber(stats.dropped_queue_full),
			failed: formatNumber(stats.dropped_failed),
			retries: formatNumber(stats.retries),
		});
		const latest = stats.last_error
			? t("settings:instrumentation.latestWithError", {
					success: formatDeliveryTime(stats.last_success_at),
					error: stats.last_error,
					errorAt: formatDeliveryTime(stats.last_error_at),
				})
			: t("settings:instrumentation.latest", { success: formatDeliveryTime(stats.last_success_at) });
		return {
			label: deliveryLabel(stats.name),
			value: explained(
				t("settings:instrumentation.deliveryCounts", {
					accepted: formatNumber(stats.accepted),
					delivered: formatNumber(stats.delivered),
				}),
				`${failures}. ${latest}`,
			),
		};
	});
}

function StateBadge({ enabled, running }: { enabled: boolean; running: boolean }): VNode {
	if (running) return <Badge tone="ok">{t("settings:instrumentation.running")}</Badge>;
	if (enabled) return <Badge tone="error">{t("settings:instrumentation.notRunning")}</Badge>;
	return <Badge>{t("settings:memory.off")}</Badge>;
}

interface BackendCardProps {
	title: string;
	purpose: string;
	enabled: boolean;
	running: boolean;
	skippedReason?: string;
	facts: KeyValueItem[];
	children?: VNode;
}

function BackendCard({ title, purpose, enabled, running, skippedReason, facts, children }: BackendCardProps): VNode {
	return (
		<Card title={title} meta={purpose} actions={<StateBadge enabled={enabled} running={running} />}>
			{skippedReason ? (
				<Notice tone="error">{t("settings:instrumentation.didNotStart", { reason: skippedReason })}</Notice>
			) : null}
			<KeyValue items={facts} />
			{children}
		</Card>
	);
}

// ── Section ─────────────────────────────────────────────────

interface TestOutcome {
	error?: string;
	success?: string;
}

interface BackendsProps {
	config: InstrumentationConfig;
	status: InstrumentationStatus;
	testing: boolean;
	outcome: TestOutcome | null;
	onTestLangfuse: () => void;
}

/** The three backend cards, extracted so the section body stays readable. */
function Backends({ config, status, testing, outcome, onTestLangfuse }: BackendsProps): VNode {
	const skippedFor = (name: string): string | undefined => status.skipped.find((s) => s.name === name)?.reason;
	const isRunning = (name: string): boolean => status.backends.includes(name);

	const captures =
		formatList(
			[
				config.langfuse.capture_input ? t("settings:instrumentation.input") : "",
				config.langfuse.capture_output ? t("settings:instrumentation.output") : "",
				config.langfuse.capture_tool_io ? t("settings:instrumentation.toolIo") : "",
			].filter(Boolean),
		) || t("settings:instrumentation.structureOnly");

	const notSet = t("settings:instrumentation.notSet");

	return (
		<>
			<BackendCard
				title="Langfuse"
				purpose={t("settings:instrumentation.langfusePurpose")}
				enabled={config.langfuse.enabled}
				running={isRunning("langfuse")}
				skippedReason={skippedFor("langfuse")}
				facts={[
					{ label: t("settings:instrumentation.address"), value: config.langfuse.host || notSet },
					{ label: t("settings:instrumentation.publicKey"), value: config.langfuse.public_key || notSet },
					{
						label: t("settings:instrumentation.secretKey"),
						value: config.langfuse.secret_key_set ? t("settings:instrumentation.set") : notSet,
					},
					{ label: t("settings:instrumentation.captures"), value: captures },
				]}
			>
				<Actions>
					<Button
						busy={testing}
						disabledReason={config.langfuse.enabled ? undefined : t("settings:instrumentation.testNeedsLangfuse")}
						onClick={onTestLangfuse}
					>
						{testing ? t("common:status.testing") : t("settings:instrumentation.testConnection")}
					</Button>
					<FormMessage error={outcome?.error} success={outcome?.success} />
				</Actions>
			</BackendCard>

			<BackendCard
				title="OpenTelemetry (Grafana, Honeycomb, Collector)"
				purpose={t("settings:instrumentation.otlpPurpose")}
				enabled={config.otlp.enabled}
				running={isRunning("otlp")}
				skippedReason={skippedFor("otlp")}
				facts={[
					{ label: t("settings:instrumentation.endpoint"), value: config.otlp.endpoint || notSet },
					{ label: t("settings:instrumentation.sends"), value: t(CONTENT_LABEL_KEYS[config.otlp.content]) },
					{
						label: t("settings:instrumentation.endUserId"),
						value: config.otlp.emit_user_id
							? t("settings:instrumentation.included")
							: explained(t("settings:instrumentation.omitted"), t("settings:instrumentation.highCardinality")),
					},
				]}
			/>

			<BackendCard
				title="Datadog"
				purpose={t("settings:instrumentation.datadogPurpose")}
				enabled={config.datadog.enabled}
				running={isRunning("datadog")}
				skippedReason={skippedFor("datadog")}
				facts={[
					{ label: t("settings:instrumentation.endpoint"), value: config.datadog.endpoint || notSet },
					{ label: t("settings:instrumentation.service"), value: config.datadog.service },
					{
						label: t("settings:voice.apiKeyLabel"),
						value: config.datadog.api_key_set
							? t("settings:instrumentation.set")
							: explained(notSet, t("settings:instrumentation.noAgentKey")),
					},
					{ label: t("settings:instrumentation.sends"), value: t(CONTENT_LABEL_KEYS[config.datadog.content]) },
				]}
			/>
		</>
	);
}

export function InstrumentationSection(): VNode {
	const [status, setStatus] = useState<InstrumentationStatus | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [outcome, setOutcome] = useState<TestOutcome | null>(null);
	const [testing, setTesting] = useState(false);

	function load(): void {
		setLoading(true);
		sendRpc<InstrumentationStatus>("instrumentation.status", {})
			.then((res) => {
				if (res.payload) setStatus(res.payload);
				setError(res.payload ? null : reasonOf(res.error));
			})
			.catch((e: Error) => setError(reasonOf(e)))
			.finally(() => {
				setLoading(false);
				rerender();
			});
	}

	useEffect(() => {
		if (connected.value) load();
	}, [connected.value]);

	function onTestLangfuse(): void {
		setTesting(true);
		setOutcome(null);
		rerender();
		sendRpc<TestResult>("instrumentation.test", { backend: "langfuse" })
			.then((res) => {
				if (res.payload?.ok) setOutcome({ success: t("settings:instrumentation.langfuseOk") });
				else
					setOutcome({
						error: res.payload?.error ?? reasonOf(res.error, t("common:errors.connectionTestFailed")),
					});
			})
			.catch((e: Error) => setOutcome({ error: reasonOf(e) }))
			.finally(() => {
				setTesting(false);
				rerender();
			});
	}

	const title = t("settings:nav.items.instrumentation");
	const notLoaded = error ? (
		<RetryNotice title={t("common:errors.instrumentationLoadFailed")} retrying={loading} onRetry={load}>
			{error}
		</RetryNotice>
	) : null;
	if (!status) {
		return (
			<Page scrolls title={title} width="narrow">
				{notLoaded ?? <Loading />}
			</Page>
		);
	}

	const { config } = status;

	return (
		<Page scrolls title={title} subtitle={<RichText text={t("settings:instrumentation.intro")} />} width="narrow">
			{config.enabled ? null : <Notice tone="neutral">{t("settings:instrumentation.off")}</Notice>}
			{notLoaded}

			<Card
				title={t("settings:memory.statusHeading")}
				actions={<StateBadge enabled={config.enabled} running={status.active} />}
			>
				<KeyValue
					items={[
						{ label: t("settings:instrumentation.environment"), value: config.environment },
						{
							label: t("settings:instrumentation.sampleRate"),
							value: t("settings:instrumentation.sampleRateValue", { pct: Math.round(config.sample_rate * 100) }),
						},
						{ label: t("settings:instrumentation.queueCapacity"), value: formatNumber(config.queue_capacity) },
						...deliveryItems(status.delivery),
					]}
				/>
			</Card>

			<Card title={t("settings:instrumentation.whatReceives")}>
				<p className="text-body">{t("settings:instrumentation.whatReceivesText")}</p>
				<Disclosure label={t("settings:technicalDetails")}>
					<p className="text-body">{t("settings:instrumentation.whatReceivesDetails")}</p>
				</Disclosure>
			</Card>

			<Backends config={config} status={status} testing={testing} outcome={outcome} onTestLangfuse={onTestLangfuse} />
		</Page>
	);
}
