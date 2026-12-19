// One source to import from (Claude Code, Codex CLI, Hermes, OpenClaw): what was
// found on this machine, what to take, and what was imported. The settings and
// the onboarding draw it inside their own frame.

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { MultiChoiceCards } from "../../components/ui/ChoiceCards";
import type { IconName } from "../../components/ui/Icon";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";

/** The names used by `ImportCategory` and `ImportStatus` in the import crates. */
type ReportCategory =
	| "identity"
	| "providers"
	| "skills"
	| "memory"
	| "channels"
	| "sessions"
	| "mcp_servers"
	| "workspace_files";
type ReportStatus = "success" | "partial" | "skipped" | "failed";

interface CategoryReport {
	category: ReportCategory;
	status: ReportStatus;
	items_imported: number;
	items_skipped: number;
}

interface ImportReport {
	categories?: CategoryReport[];
	total_imported?: number;
}

export interface ImportChoice<Key extends string> {
	key: Key;
	title: string;
	icon: IconName;
	available: boolean;
	detail?: string;
}

interface ImportSourceProps<Scan extends { detected?: boolean }, Key extends string> {
	/** Name of the product, as its users write it. */
	product: string;
	detectMethod: string;
	importMethod: string;
	intro: (scan: Scan) => ComponentChildren;
	choices: (scan: Scan) => ImportChoice<Key>[];
	/** What this source has and Antre cannot take. */
	unsupported?: (scan: Scan) => string | null;
}

const CATEGORY_LABELS: Record<ReportCategory, string> = {
	identity: "settings:importer.cat.identity",
	providers: "settings:importer.cat.providers",
	skills: "settings:importer.cat.skills",
	memory: "settings:importer.cat.memory",
	channels: "settings:importer.cat.channels",
	sessions: "settings:importer.cat.sessions",
	mcp_servers: "settings:importer.cat.mcpServers",
	workspace_files: "settings:importer.cat.workspaceFiles",
};

const STATUS_BADGES: Record<ReportStatus, { tone: "ok" | "warn" | "neutral" | "error"; label: string }> = {
	success: { tone: "ok", label: "settings:importer.status.success" },
	partial: { tone: "warn", label: "settings:importer.status.partial" },
	skipped: { tone: "neutral", label: "settings:importer.status.skipped" },
	failed: { tone: "error", label: "settings:importer.status.failed" },
};

function importedCount(report: ImportReport): number {
	if (report.total_imported !== undefined) return report.total_imported;
	return (report.categories ?? []).reduce((sum, entry) => sum + (Number(entry.items_imported) || 0), 0);
}

function ReportRow({ entry }: { entry: CategoryReport }): VNode {
	const status = STATUS_BADGES[entry.status] ?? STATUS_BADGES.failed;
	const label = CATEGORY_LABELS[entry.category];
	return (
		<ListRow
			title={label ? t(label) : entry.category}
			meta={t("settings:importer.categoryCounts", { imported: entry.items_imported, skipped: entry.items_skipped })}
			badges={<Badge tone={status.tone}>{t(status.label)}</Badge>}
		/>
	);
}

export function ImportSource<Scan extends { detected?: boolean }, Key extends string>({
	product,
	detectMethod,
	importMethod,
	intro,
	choices,
	unsupported,
}: ImportSourceProps<Scan, Key>): VNode {
	const [loading, setLoading] = useState(true);
	const [scan, setScan] = useState<Scan | null>(null);
	const [importing, setImporting] = useState(false);
	const [report, setReport] = useState<ImportReport | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [left, setLeft] = useState<Key[]>([]);

	useEffect(() => {
		let cancelled = false;
		sendRpc<Scan>(detectMethod, {}).then((res) => {
			if (cancelled) return;
			if (res?.ok) setScan(res.payload ?? null);
			else setError(`${t("settings:importer.scanFailed", { product })}\n${res?.error?.serverMessage ?? ""}`.trim());
			setLoading(false);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	function runImport(keys: Key[]): void {
		setImporting(true);
		setError(null);
		const selection = Object.fromEntries(keys.map((key) => [key, !left.includes(key)]));
		sendRpc<ImportReport>(importMethod, selection).then((res) => {
			setImporting(false);
			if (res?.ok) setReport(res.payload ?? {});
			else setError(res?.error?.serverMessage || res?.error?.message || t("settings:importer.failed"));
		});
	}

	if (loading) {
		return (
			<Section title={product}>
				<Loading label={t("settings:importer.scanning")} />
			</Section>
		);
	}

	const failure = error ? (
		<Notice tone="error">
			<span className="whitespace-pre-line">{error}</span>
		</Notice>
	) : null;

	if (!scan?.detected) {
		return (
			<Section title={product}>
				{failure ?? <EmptyState icon="import" title={t("settings:importer.notDetected", { product })} />}
			</Section>
		);
	}

	if (report) {
		return (
			<Section title={product} hint={intro(scan)}>
				<Notice tone="ok">{t("settings:importer.complete", { count: importedCount(report) })}</Notice>
				{report.categories?.length ? (
					<List label={t("settings:importer.results")}>
						{report.categories.map((entry) => (
							<ReportRow key={entry.category} entry={entry} />
						))}
					</List>
				) : null}
				<Actions>
					<Button onClick={() => setReport(null)}>{t("settings:importer.importAgain")}</Button>
				</Actions>
			</Section>
		);
	}

	const offered = choices(scan);
	const available = offered.filter((choice) => choice.available).map((choice) => choice.key);
	const taken = available.filter((key) => !left.includes(key));
	const note = unsupported?.(scan);

	return (
		<Section title={product} hint={intro(scan)}>
			<MultiChoiceCards
				label={t("settings:importer.choose")}
				options={offered.map((choice) => ({
					value: choice.key,
					title: choice.title,
					icon: choice.icon,
					meta: choice.available ? choice.detail : undefined,
					disabledReason: choice.available ? undefined : t("settings:importer.notFound"),
				}))}
				values={taken}
				disabled={importing}
				onChange={(_values, toggled) =>
					setLeft((keys) => (keys.includes(toggled) ? keys.filter((key) => key !== toggled) : [...keys, toggled]))
				}
			/>
			{note ? <p className="text-caption text-ink-muted">{note}</p> : null}
			{failure}
			<Actions>
				<Button
					variant="primary"
					busy={importing}
					disabledReason={taken.length === 0 ? t("settings:importer.chooseOne") : undefined}
					onClick={() => runImport(offered.map((choice) => choice.key))}
				>
					{importing ? t("settings:importer.importing") : t("settings:importer.importSelected")}
				</Button>
			</Actions>
		</Section>
	);
}
