import type { ComponentProps } from "preact";

type Own =
	| "class"
	| "className"
	| "children"
	| "role"
	| "ref"
	| "title"
	| "label"
	| "size"
	| "icon"
	| "value"
	| "disabled"
	| "onChange"
	| "onClose"
	| "onSearch"
	| "onSelect"
	| "onSubmit"
	| "onToggle";

/**
 * Native attributes a component passes on to its root element, or to the control
 * itself for a field. A new component takes them: TypeScript does not check
 * `data-*` and `aria-*` in JSX, so one that drops a test id gives no error.
 */
export type RootProps<
	Tag extends "div" | "dl" | "fieldset" | "details" | "section" | "button" | "span" | "ol" = "div",
> = Omit<ComponentProps<Tag>, Own>;
