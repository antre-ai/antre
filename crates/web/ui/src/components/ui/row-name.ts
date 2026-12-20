// The same few buttons on each row of a list, "Edit" or "Delete", are told apart by the title of their row: their
// name ends with it, "Edit Writer", for a screen reader that lists the buttons of a page.

import { type ComponentChildren, createContext, isValidElement } from "preact";
import { useContext } from "preact/hooks";
import { useUniqueId } from "./hooks";

/** The row that the buttons of `actions` belong to. */
interface Row {
	titleId: string;
	/** The text of the title, in its tags too; nothing for what a component writes by itself. */
	title: string;
}

export const RowContext = createContext<Row | null>(null);

export function titleText(title: ComponentChildren): string {
	if (typeof title === "string" || typeof title === "number") return String(title);
	if (Array.isArray(title)) return title.map(titleText).join("");
	return isValidElement(title) ? titleText(title.props.children) : "";
}

interface ButtonName {
	id?: unknown;
	"aria-label"?: unknown;
	"aria-labelledby"?: unknown;
}

/** What names a button after its own text: nothing for one that its page has named. */
export function useRowName(own: ButtonName): { id?: string; "aria-labelledby"?: string } {
	const row = useContext(RowContext);
	const newId = useUniqueId();
	if (!row || own["aria-labelledby"]) return {};
	const { "aria-label": label } = own;
	if (typeof label === "string" && row.title && label.includes(row.title)) return {};
	const id = typeof own.id === "string" ? own.id : newId;
	return { id, "aria-labelledby": `${id} ${row.titleId}` };
}
