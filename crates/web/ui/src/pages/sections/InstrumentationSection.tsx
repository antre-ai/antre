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
import { Badge, Loading, SectionHeading, StatusMessage, SubHeading } from "../../components/forms";
import { RichText } from "../../components/RichText";
import { formatDateTime } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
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

// ── Read-only field rows ────────────────────────────────────

interface RowProps {
	label: string;
	value: string;
	hint?: string;
}

function Row({ label, value, hint }: RowProps): VNode {
	return (
		<div className="flex items-baseline justify-between gap-4 py-1 border-b border-[var(--border)] last:border-0">
			<span className="text-xs text-[var(--muted)] shrink-0">{label}</span>
			<span className="text-xs text-right break-all">
				{value}
				{hint ? <span className="block text-[var(--muted)]">{hint}</span> : null}
			</span>
		</div>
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
	if (!value) return "never";
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? value : formatDateTime(parsed);
}

interface DeliveryRowsProps {
	delivery: DeliveryStats[];
}

function DeliveryRows({ delivery }: DeliveryRowsProps): VNode {
	if (delivery.length === 0) {
		return <Row label={t("crons:jobs.delivery")} value={t("settings:instrumentation.noExporters")} />;
	}

	return (
		<>
			{delivery.map((stats) => {
				const failures = t("settings:instrumentation.failures", {
					drops: stats.dropped_queue_full,
					failed: stats.dropped_failed,
					retries: stats.retries,
				});
				const latest = stats.last_error
					? t("settings:instrumentation.latestWithError", {
							success: formatDeliveryTime(stats.last_success_at),
							error: stats.last_error,
							errorAt: formatDeliveryTime(stats.last_error_at),
						})
					: t("settings:instrumentation.latest", { success: formatDeliveryTime(stats.last_success_at) });
				return (
					<Row
						key={stats.name}
						label={deliveryLabel(stats.name)}
						value={`${stats.accepted} enqueued, ${stats.delivered} delivered`}
						hint={`${failures}. ${latest}`}
					/>
				);
			})}
		</>
	);
}

interface BackendCardProps {
	title: string;
	purpose: string;
	enabled: boolean;
	running: boolean;
	skippedReason?: string;
	children: VNode | VNode[];
}

function BackendCard({ title, purpose, enabled, running, skippedReason, children }: BackendCardProps): VNode {
	return (
		<div className="rounded border border-[var(--border)] p-3 flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2">
				<span className="font-medium text-sm">{title}</span>
				{running ? (
					<Badge label={t("crons:jobs.statusRunning")} variant="running" />
				) : enabled ? (
					<Badge label={t("settings:instrumentation.notRunning")} variant="error" />
				) : (
					<Badge label={t("settings:memory.off")} variant="muted" />
				)}
			</div>
			<p className="text-xs text-[var(--muted)]">{purpose}</p>
			{skippedReason ? (
				<p className="text-xs text-[var(--danger)]">
					{t("settings:instrumentation.didNotStart", { reason: skippedReason })}
				</p>
			) : null}
			{children}
		</div>
	);
}

// ── Section ─────────────────────────────────────────────────

interface BackendsProps {
	config: InstrumentationConfig;
	status: InstrumentationStatus;
	testing: boolean;
	onTestLangfuse: () => void;
}

/** The three backend cards, extracted so the section body stays readable. */
function Backends({ config, status, testing, onTestLangfuse }: BackendsProps): VNode {
	const skippedFor = (name: string): string | undefined => status.skipped.find((s) => s.name === name)?.reason;
	const isRunning = (name: string): boolean => status.backends.includes(name);

	const captures =
		[
			config.langfuse.capture_input ? t("settings:instrumentation.input") : null,
			config.langfuse.capture_output ? t("settings:instrumentation.output") : null,
			config.langfuse.capture_tool_io ? t("settings:instrumentation.toolIo") : null,
		]
			.filter(Boolean)
			.join(", ") || t("settings:instrumentation.structureOnly");

	return (
		<>
			<BackendCard
				title="Langfuse"
				purpose={t("settings:instrumentation.langfusePurpose")}
				enabled={config.langfuse.enabled}
				running={isRunning("langfuse")}
				skippedReason={skippedFor("langfuse")}
			>
				<Row label={t("crons:jobs.host")} value={config.langfuse.host || t("settings:instrumentation.notSet")} />
				<Row
					label={t("settings:instrumentation.publicKey")}
					value={config.langfuse.public_key || t("settings:instrumentation.notSet")}
				/>
				<Row
					label={t("channels:nostr.secretKey")}
					value={config.langfuse.secret_key_set ? t("common:status.configured") : t("settings:instrumentation.notSet")}
				/>
				<Row label={t("settings:instrumentation.captures")} value={captures} />
				<button
					type="button"
					className="provider-btn self-start"
					disabled={testing || !config.langfuse.enabled}
					onClick={onTestLangfuse}
				>
					{testing ? t("common:status.testing") : t("settings:instrumentation.testConnection")}
				</button>
			</BackendCard>

			<BackendCard
				title="OpenTelemetry (Grafana, Honeycomb, Collector)"
				purpose={t("settings:instrumentation.otlpPurpose")}
				enabled={config.otlp.enabled}
				running={isRunning("otlp")}
				skippedReason={skippedFor("otlp")}
			>
				<Row
					label={t("settings:instrumentation.endpoint")}
					value={config.otlp.endpoint || t("settings:instrumentation.notSet")}
				/>
				<Row label={t("settings:instrumentation.sends")} value={t(CONTENT_LABEL_KEYS[config.otlp.content])} />
				<Row
					label={t("settings:instrumentation.endUserId")}
					value={
						config.otlp.emit_user_id ? t("settings:instrumentation.included") : t("settings:instrumentation.omitted")
					}
					hint={config.otlp.emit_user_id ? undefined : t("settings:instrumentation.highCardinality")}
				/>
			</BackendCard>

			<BackendCard
				title="Datadog"
				purpose={t("settings:instrumentation.datadogPurpose")}
				enabled={config.datadog.enabled}
				running={isRunning("datadog")}
				skippedReason={skippedFor("datadog")}
			>
				<Row
					label={t("settings:instrumentation.endpoint")}
					value={config.datadog.endpoint || t("settings:instrumentation.notSet")}
				/>
				<Row label={t("settings:instrumentation.service")} value={config.datadog.service} />
				<Row
					label={t("settings:voice.apiKeyLabel")}
					value={config.datadog.api_key_set ? t("common:status.configured") : t("settings:instrumentation.notSet")}
					hint={config.datadog.api_key_set ? undefined : t("settings:instrumentation.noAgentKey")}
				/>
				<Row label={t("settings:instrumentation.sends")} value={t(CONTENT_LABEL_KEYS[config.datadog.content])} />
			</BackendCard>
		</>
	);
}

/** Explains why backends receive different data. */
function ProfileExplainer(): VNode {
	return (
		<div className="rounded border border-[var(--border)] p-3 flex flex-col gap-1">
			<SubHeading title={t("settings:instrumentation.whatReceives")} />
			<p className="text-xs text-[var(--muted)]">{t("settings:instrumentation.whatReceivesText")}</p>
		</div>
	);
}

export function InstrumentationSection(): VNode {
	const [status, setStatus] = useState<InstrumentationStatus | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [success, setSuccess] = useState<string | null>(null);
	const [testing, setTesting] = useState(false);

	useEffect(() => {
		if (!connected.value) return;
		setLoading(true);
		setError(null);
		sendRpc<InstrumentationStatus>("instrumentation.status", {})
			.then((res) => {
				if (res.payload) setStatus(res.payload);
				else setError(res.error?.message ?? t("common:errors.instrumentationLoadFailed"));
			})
			.catch((e: Error) => setError(e.message))
			.finally(() => {
				setLoading(false);
				rerender();
			});
	}, [connected.value]);

	function onTestLangfuse(): void {
		setTesting(true);
		setError(null);
		setSuccess(null);
		rerender();
		sendRpc<TestResult>("instrumentation.test", { backend: "langfuse" })
			.then((res) => {
				if (res.payload?.ok) setSuccess(t("settings:instrumentation.langfuseOk"));
				else setError(res.payload?.error ?? res.error?.message ?? t("common:errors.connectionTestFailed"));
			})
			.catch((e: Error) => setError(e.message))
			.finally(() => {
				setTesting(false);
				rerender();
			});
	}

	if (loading) return <Loading />;
	if (!status) {
		return (
			<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
				<SectionHeading title={t("settings:nav.items.instrumentation")} />
				<StatusMessage error={error} success={success} />
			</div>
		);
	}

	const { config } = status;

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:nav.items.instrumentation")} />

			<p className="text-xs text-[var(--muted)]">
				<RichText text={t("settings:instrumentation.intro")} />
			</p>

			{config.enabled ? null : <p className="text-xs text-[var(--muted)]">{t("settings:instrumentation.off")}</p>}

			<StatusMessage error={error} success={success} />
			<ProfileExplainer />

			<div className="rounded border border-[var(--border)] p-3 flex flex-col gap-1">
				<SubHeading title={t("settings:memory.statusHeading")} />
				<Row
					label={t("settings:instrumentation.active")}
					value={status.active ? t("common:status.yes") : t("common:status.no")}
				/>
				<Row
					label={t("settings:instrumentation.backends")}
					value={status.backends.length > 0 ? status.backends.join(", ") : t("settings:memory.modelNone")}
				/>
				<Row label={t("settings:nav.items.environment")} value={config.environment} />
				<Row
					label={t("settings:instrumentation.sampleRate")}
					value={t("settings:instrumentation.sampleRateValue", { pct: Math.round(config.sample_rate * 100) })}
				/>
				<Row label={t("settings:instrumentation.queueCapacity")} value={String(config.queue_capacity)} />
				<DeliveryRows delivery={status.delivery} />
			</div>

			<Backends config={config} status={status} testing={testing} onTestLangfuse={onTestLangfuse} />
		</div>
	);
}
