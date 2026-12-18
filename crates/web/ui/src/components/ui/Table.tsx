import { type ComponentChildren, type ComponentProps, Fragment, type VNode } from "preact";
import { classNames } from "./class-names";
import { Icon } from "./Icon";
import type { RootProps } from "./root-props";

export interface Column<Row> {
	id: string;
	header: string;
	cell: (row: Row) => ComponentChildren;
	/** `end` for numbers, so their digits line up. */
	align?: "start" | "end";
	/** Lets long text wrap; cells stay on one line otherwise. */
	wrap?: boolean;
	/** Can be sorted: the header becomes a button. */
	sortable?: boolean;
	/** The header is for screen readers only: an actions column. */
	hideHeader?: boolean;
}

export interface Sort {
	column: string;
	direction: "ascending" | "descending";
}

export interface TableProps<Row> extends RootProps<"section"> {
	/** Names the table for screen readers. */
	label: string;
	columns: ReadonlyArray<Column<Row>>;
	rows: ReadonlyArray<Row>;
	rowKey: (row: Row) => string;
	/** A test id or a context menu on the `<tr>`. What opens or acts is a button in a cell. */
	rowAttributes?: (row: Row) => ComponentProps<"tr">;
	/** Shown under a row that is open; null for the others. */
	detail?: (row: Row) => ComponentChildren;
	sort?: Sort;
	onSort?: (sort: Sort) => void;
	/** On phones, each row becomes a small card with its column names, instead of scrolling sideways. The headers go
	    away, and sorting with them: give a `SelectField` for the order if it matters there. */
	stackOnPhone?: boolean;
	/** Shown instead of the rows when there are none. */
	empty?: ComponentChildren;
	className?: string;
}

function nextSort(column: string, sort: Sort | undefined): Sort {
	const ascending = sort?.column === column && sort.direction === "ascending";
	return { column, direction: ascending ? "descending" : "ascending" };
}

interface HeaderCellProps<Row> {
	column: Column<Row>;
	sort?: Sort;
	onSort?: (sort: Sort) => void;
}

function HeaderCell<Row>({ column, sort, onSort }: HeaderCellProps<Row>): VNode {
	const sorted = sort?.column === column.id ? sort.direction : undefined;
	return (
		<th
			scope="col"
			className={column.align === "end" ? "is-end" : undefined}
			aria-sort={column.sortable ? (sorted ?? "none") : undefined}
		>
			{column.sortable && onSort ? (
				<button type="button" className="an-table__sort" onClick={() => onSort(nextSort(column.id, sort))}>
					{column.header}
					<Icon name="chevron-down" size="sm" className={sorted === "ascending" ? "is-flipped" : undefined} />
				</button>
			) : (
				<span className={column.hideHeader ? "sr-only" : undefined}>{column.header}</span>
			)}
		</th>
	);
}

/** Values to compare across rows. For things to act on, use a `List`. */
export function Table<Row>({
	label,
	columns,
	rows,
	rowKey,
	rowAttributes,
	detail,
	sort,
	onSort,
	stackOnPhone,
	empty,
	className,
	...rest
}: TableProps<Row>): VNode {
	const box = { ...rest, className: classNames("an-table-box", className) };
	if (rows.length === 0 && empty) return <section {...box}>{empty}</section>;
	return (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: the region scrolls sideways, which the keyboard must reach.
		<section {...box} aria-label={label} tabIndex={0}>
			<table className={classNames("an-table", stackOnPhone && "an-table--stack")}>
				<thead>
					<tr>
						{columns.map((column) => (
							<HeaderCell key={column.id} {...{ column, sort, onSort }} />
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => {
						const opened = detail?.(row);
						return (
							<Fragment key={rowKey(row)}>
								<tr {...rowAttributes?.(row)}>
									{columns.map((column) => (
										<td
											key={column.id}
											data-label={column.hideHeader ? undefined : column.header}
											className={classNames(column.align === "end" && "is-end", column.wrap && "is-wrap") || undefined}
										>
											{column.cell(row)}
										</td>
									))}
								</tr>
								{opened ? (
									<tr className="an-table__detail">
										<td colSpan={columns.length}>{opened}</td>
									</tr>
								) : null}
							</Fragment>
						);
					})}
				</tbody>
			</table>
		</section>
	);
}
