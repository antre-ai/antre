import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Actions } from "../../../components/ui/Card";
import { Icon } from "../../../components/ui/Icon";
import { IconButton } from "../../../components/ui/IconButton";
import { SelectField } from "../../../components/ui/Select";
import { EmptyState, Loading } from "../../../components/ui/States";
import { type Column, type Sort, Table } from "../../../components/ui/Table";
import { formatBytes, formatDateTime } from "../../../format";
import { t } from "../../../i18n";
import type { FileEntry } from "./api";
import { type FileSort, sortedEntries } from "./sort";

interface FileRowHandlers {
	onOpenFolder: (entry: FileEntry) => void;
	onDownload: (entry: FileEntry) => void;
	onRename: (entry: FileEntry) => void;
	onMove: (entry: FileEntry) => void;
	onDelete: (entry: FileEntry) => void;
}

interface FilesTableProps extends FileRowHandlers {
	entries: FileEntry[];
	loading: boolean;
}

function FileName({ entry, onOpenFolder, onDownload }: { entry: FileEntry } & FileRowHandlers): VNode {
	const open = { directory: onOpenFolder, file: onDownload, other: null }[entry.kind];
	return (
		<span className="inline-flex min-w-0 items-center gap-2">
			<Icon name={entry.kind === "directory" ? "folder" : "file"} />
			{open ? (
				<Button variant="link" longLabel="wrap" className="text-left max-md:text-right" onClick={() => open(entry)}>
					{entry.name}
				</Button>
			) : (
				<span>{entry.name}</span>
			)}
		</span>
	);
}

function FileActions({ entry, onDownload, onRename, onMove, onDelete }: { entry: FileEntry } & FileRowHandlers): VNode {
	const { name, kind } = entry;
	return (
		<Actions align="end">
			{kind === "file" ? (
				<Button size="sm" onClick={() => onDownload(entry)} aria-label={t("settings:files.downloadNamed", { name })}>
					{t("settings:files.download")}
				</Button>
			) : null}
			{kind === "other" ? null : (
				<>
					<IconButton icon="edit" label={t("settings:files.renameTitle", { name })} onClick={() => onRename(entry)} />
					<Button size="sm" onClick={() => onMove(entry)} aria-label={t("settings:files.moveTitle", { name })}>
						{t("settings:files.move")}
					</Button>
				</>
			)}
			<IconButton
				icon="trash"
				tone="danger"
				label={t("settings:files.deleteNamed", { name })}
				onClick={() => onDelete(entry)}
			/>
		</Actions>
	);
}

const ORDERS: ReadonlyArray<FileSort & { label: string }> = [
	{ column: "name", direction: "ascending", label: "settings:files.orderNameAscending" },
	{ column: "name", direction: "descending", label: "settings:files.orderNameDescending" },
	{ column: "modifiedAt", direction: "descending", label: "settings:files.orderNewest" },
	{ column: "modifiedAt", direction: "ascending", label: "settings:files.orderOldest" },
	{ column: "sizeBytes", direction: "descending", label: "settings:files.orderLargest" },
	{ column: "sizeBytes", direction: "ascending", label: "settings:files.orderSmallest" },
];

export function FilesTable({ entries, loading, ...handlers }: FilesTableProps): VNode {
	const [sort, setSort] = useState<FileSort>({ column: "name", direction: "ascending" });

	/** The newest and the largest come first when one starts to sort by date or size. */
	function onSort(next: Sort): void {
		const { column, direction } = next as FileSort;
		const starts = column !== sort.column;
		setSort({ column, direction: starts && column !== "name" ? "descending" : direction });
	}

	const columns: Column<FileEntry>[] = [
		{
			id: "name",
			header: t("settings:files.filename"),
			sortable: true,
			wrap: true,
			cell: (entry) => <FileName entry={entry} {...handlers} />,
		},
		{
			id: "modifiedAt",
			header: t("settings:files.modified"),
			sortable: true,
			cell: (entry) => formatDateTime(entry.modifiedAt),
		},
		{
			id: "sizeBytes",
			header: t("settings:files.size"),
			sortable: true,
			align: "end",
			cell: (entry) => (entry.kind === "directory" ? "—" : formatBytes(entry.sizeBytes)),
		},
		{
			id: "actions",
			header: t("settings:files.actions"),
			hideHeader: true,
			cell: (entry) => <FileActions entry={entry} {...handlers} />,
		},
	];

	return (
		<div className="flex flex-col gap-3">
			{/* On a phone the rows are cards, without the headers that sort them. */}
			{entries.length > 1 ? (
				<div className="md:hidden">
					<SelectField
						label={t("settings:files.sortBy")}
						value={`${sort.column} ${sort.direction}`}
						onChange={(value) => {
							const [column, direction] = value.split(" ");
							setSort({ column, direction } as FileSort);
						}}
						options={ORDERS.map(({ column, direction, label }) => ({
							value: `${column} ${direction}`,
							label: t(label),
						}))}
					/>
				</div>
			) : null}
			<Table
				label={t("settings:files.filesTable")}
				columns={columns}
				rows={loading ? [] : sortedEntries(entries, sort)}
				rowKey={(entry) => entry.path}
				sort={sort}
				onSort={onSort}
				stackOnPhone
				empty={
					loading ? (
						<Loading block label={t("settings:files.loadingFiles")} />
					) : (
						<EmptyState icon="folder" title={t("settings:files.emptyTitle")}>
							{t("settings:files.emptyHint")}
						</EmptyState>
					)
				}
			/>
		</div>
	);
}
