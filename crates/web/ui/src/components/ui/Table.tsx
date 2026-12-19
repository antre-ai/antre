import type { ComponentChildren, ComponentProps, VNode } from "preact";
import { classNames } from "./class-names";
import { cameThrough } from "./event-path";
import { Icon } from "./Icon";
import { LAYERS } from "./layers";
import type { RootProps } from "./root-props";

export interface Column<Row> {
	id: string;
	header: string;
	cell: (row: Row) => ComponentChildren;
	/** `end` for numbers, so their digits line up. */
	align?: "start" | "end";
	/** Lets long text wrap, under 12rem only when the table scrolls; cells stay on one line otherwise.
	    `narrow` goes down to the longest word, for several such columns that share the page. */
	wrap?: boolean | "narrow";
	/** Its place in the card of `stackOnPhone`: the `title` is the first line, without its header, and the
	    `actions` are at the end of that line. The other columns come under them, each with its header. */
	card?: "title" | "actions";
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
	/** A test id or a context menu on the `<tr>`. */
	rowAttributes?: (row: Row) => ComponentProps<"tr">;
	/**
	 * What a click anywhere on the row does: shows its `detail`, opens its page. Nothing for a row that does not act.
	 * The first cell becomes the button that does it from the keyboard, so it names the row: text only, no control.
	 * Controls of the other cells, and what they open, still act alone.
	 */
	rowAction?: (row: Row) => (() => void) | undefined;
	/** Shown under a row that is open; null for the others. */
	detail?: (row: Row) => ComponentChildren;
	sort?: Sort;
	onSort?: (sort: Sort) => void;
	/** Keeps the headers in view: the rows scroll inside the box, whose height comes from `className` (`max-h-96`, `flex-1`). */
	stickyHeader?: boolean;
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

const CONTROLS = "a, button, input, select, textarea, label, summary, [role=switch], [role=combobox]";

/** A click that is for the row itself: not for a control in it or what it opened, nor the end of a selected text. */
function isForRow(event: MouseEvent): boolean {
	if (cameThrough(event, `${CONTROLS}, ${LAYERS}`)) return false;
	return !window.getSelection()?.toString();
}

function cellClass<Row>({ align, wrap, card }: Column<Row>): string | undefined {
	return (
		classNames(
			align === "end" && "is-end",
			wrap && "is-wrap",
			wrap === "narrow" && "is-narrow",
			card && `is-card-${card}`,
		) || undefined
	);
}

interface TableRowProps<Row> extends Pick<TableProps<Row>, "columns" | "rowAttributes" | "rowAction" | "detail"> {
	row: Row;
}

function TableRow<Row>({ row, columns, rowAttributes, rowAction, detail }: TableRowProps<Row>): VNode {
	const opened = detail?.(row);
	const act = rowAction?.(row);
	const attributes = rowAttributes?.(row);
	const firstCell = (content: ComponentChildren): ComponentChildren =>
		act ? (
			<button type="button" className="an-table__open" aria-expanded={detail ? !!opened : undefined} onClick={act}>
				{detail ? <Icon name="chevron-right" size="sm" className={opened ? "is-turned" : undefined} /> : null}
				<span>{content}</span>
			</button>
		) : (
			content
		);
	return (
		<>
			<tr
				{...attributes}
				className={classNames(attributes?.className?.toString(), act && "is-acting") || undefined}
				onClick={(event) => {
					attributes?.onClick?.(event);
					if (act && isForRow(event)) act();
				}}
			>
				{columns.map((column, index) => (
					<td
						key={column.id}
						data-label={column.hideHeader || column.card ? undefined : column.header}
						className={cellClass(column)}
					>
						{index === 0 ? firstCell(column.cell(row)) : column.cell(row)}
					</td>
				))}
			</tr>
			{opened ? (
				<tr className="an-table__detail">
					<td colSpan={columns.length}>{opened}</td>
				</tr>
			) : null}
		</>
	);
}

/** Values to compare across rows. For things to act on, use a `List`. */
export function Table<Row>({
	label,
	columns,
	rows,
	rowKey,
	rowAttributes,
	rowAction,
	detail,
	sort,
	onSort,
	stickyHeader,
	stackOnPhone,
	empty,
	className,
	...rest
}: TableProps<Row>): VNode {
	const box = { ...rest, className: classNames("an-table-box", stickyHeader && "an-table-box--scrolls", className) };
	if (rows.length === 0 && empty) return <section {...box}>{empty}</section>;
	return (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: the region scrolls, which the keyboard must reach.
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
					{rows.map((row) => (
						<TableRow key={rowKey(row)} {...{ row, columns, rowAttributes, rowAction, detail }} />
					))}
				</tbody>
			</table>
		</section>
	);
}
