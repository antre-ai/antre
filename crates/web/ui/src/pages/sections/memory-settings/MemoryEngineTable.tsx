import type { ComponentChildren, VNode } from "preact";
import { Icon } from "../../../components/ui/Icon";
import { type Column, Table } from "../../../components/ui/Table";
import { t } from "../../../i18n";

interface EngineFeature {
	id: string;
	name: string;
	builtin: ComponentChildren;
	zvec: ComponentChildren;
	qmd: ComponentChildren;
}

/** A tick, with what is special about it when there is something to say. */
function supported(detail?: string): VNode {
	return (
		<span className="inline-flex items-center gap-1 text-state-ok">
			<Icon name="check" size="sm" />
			{detail ?? <span className="sr-only">{t("common:status.yes")}</span>}
		</span>
	);
}

function unsupported(): VNode {
	return (
		<span className="inline-flex text-ink-muted">
			<Icon name="x" size="sm" />
			<span className="sr-only">{t("common:status.no")}</span>
		</span>
	);
}

function engineFeatures(): EngineFeature[] {
	return [
		{
			id: "search",
			name: t("settings:memory.searchType"),
			builtin: t("settings:memory.builtInSearchType"),
			zvec: t("settings:memory.zvecSearchType"),
			qmd: t("settings:memory.qmdSearchType"),
		},
		{
			id: "dependency",
			name: t("settings:memory.externalDependency"),
			builtin: t("settings:memory.noDependency"),
			zvec: t("settings:memory.cppZvecLibrary"),
			qmd: t("settings:memory.nodejsBun"),
		},
		{
			id: "cache",
			name: t("settings:memory.embeddingCache"),
			builtin: t("settings:memory.sqlite"),
			zvec: t("settings:memory.redbLsmTree"),
			qmd: unsupported(),
		},
		{
			id: "batch",
			name: t("settings:memory.batchOperations"),
			builtin: supported(),
			zvec: supported(),
			qmd: unsupported(),
		},
		{
			id: "fallback",
			name: t("settings:memory.gracefulFallback"),
			builtin: "—",
			zvec: supported(t("settings:memory.fallbackToSqlite")),
			qmd: supported(t("settings:memory.fallbackToSqlite")),
		},
		{
			id: "reranking",
			name: t("settings:memory.reranking"),
			builtin: supported(),
			zvec: supported(t("settings:memory.rerankingZvec")),
			qmd: supported(t("settings:memory.rerankingQmd")),
		},
		{
			id: "audience",
			name: t("settings:memory.bestFor"),
			builtin: t("settings:memory.mostUsers"),
			zvec: t("settings:memory.zvecBestFor"),
			qmd: t("settings:memory.powerUsers"),
		},
	];
}

/** Lets four columns share the width of a page; a `wrap` column asks for 12rem. */
function breakable(content: ComponentChildren): VNode {
	return <span className="whitespace-normal">{content}</span>;
}

/** What each memory engine does, side by side. */
export function MemoryEngineTable(): VNode {
	const columns: Column<EngineFeature>[] = [
		{ id: "feature", header: t("settings:memory.feature"), cell: (feature) => breakable(feature.name) },
		{ id: "builtin", header: t("settings:memory.builtIn"), cell: (feature) => breakable(feature.builtin) },
		{ id: "zvec", header: t("settings:memory.zvec"), cell: (feature) => breakable(feature.zvec) },
		{ id: "qmd", header: t("settings:memory.qmd"), cell: (feature) => breakable(feature.qmd) },
	];
	return (
		<Table
			label={t("settings:memory.backendHeading")}
			columns={columns}
			rows={engineFeatures()}
			rowKey={(feature) => feature.id}
			stackOnPhone
		/>
	);
}
