import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Actions } from "../../../components/ui/Card";
import { Icon } from "../../../components/ui/Icon";
import { IconButton } from "../../../components/ui/IconButton";
import { MenuButton, type MenuSpec } from "../../../components/ui/Menu";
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
	onDelete: (entry: FileEntry, row: Element | null) => void;
}

interface FilesTableProps extends FileRowHandlers {
	/** Null until the folder is loaded. */
	entries: FileEntry[] | null;
}

function FileName({ entry, onOpenFolder, onDownload }: { entry: FileEntry } & FileRowHandlers): VNode {
	const open = { directory: onOpenFolder, file: onDownload, other: null }[entry.kind];
	return (
		<span className="inline-flex min-w-0 items-center gap-2">
			<Icon name={entry.kind === "directory" ? "folder" : "file"} />
			{open ? (
				<Button variant="link" longLabel="wrap" className="text-left" onClick={() => open(entry)}>
					{entry.name}
				</Button>
			) : (
				<span className="text-left">{entry.name}</span>
			)}
		</span>
	);
}

function FileActions({ entry, onDownload, onRename, onMove, onDelete }: { entry: FileEntry } & FileRowHandlers): VNode {
	const { name, kind } = entry;
	const cell = useRef<HTMLDivElement>(null);
	const label = t("settings:files.actionsNamed", { name });
	const changes: MenuSpec["items"] =
		kind === "other"
			? []
			: [
					{ id: "rename", label: t("common:actions.rename"), icon: "edit", onSelect: () => onRename(entry) },
					{ id: "move", label: t("settings:files.move"), icon: "folder", onSelect: () => onMove(entry) },
				];
	return (
		// As wide as its buttons: the column would shrink until they stand on two lines.
		<div ref={cell} className="ml-auto w-max">
			<Actions align="end">
				{kind === "file" ? (
					<IconButton
						icon="download"
						label={t("settings:files.downloadNamed", { name })}
						onClick={() => onDownload(entry)}
					/>
				) : null}
				<MenuButton
					label={label}
					getMenu={() => ({
						label,
						items: [
							...changes,
							{
								id: "delete",
								label: t("settings:files.delete"),
								icon: "trash",
								danger: true,
								separatorBefore: changes.length > 0,
								onSelect: () => onDelete(entry, cell.current?.closest("tr") ?? null),
							},
						],
					})}
				/>
			</Actions>
		</div>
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

export function FilesTable({ entries, ...handlers }: FilesTableProps): VNode {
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
			{entries && entries.length > 1 ? (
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
				rows={sortedEntries(entries ?? [], sort)}
				rowKey={(entry) => entry.path}
				sort={sort}
				onSort={onSort}
				stackOnPhone
				empty={
					entries ? (
						<EmptyState icon="folder" title={t("settings:files.emptyTitle")}>
							{t("settings:files.emptyHint")}
						</EmptyState>
					) : (
						<Loading block label={t("settings:files.loadingFiles")} />
					)
				}
			/>
		</div>
	);
}
