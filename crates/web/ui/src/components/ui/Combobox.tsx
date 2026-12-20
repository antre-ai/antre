import type { Ref, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { blockedAttributes } from "./blocked";
import type { ButtonSize } from "./button-class";
import { ChipButton, type ChipLook } from "./Chip";
import { classNames } from "./class-names";
import type { ComboboxOption, OptionGroup } from "./combobox-options";
import { type ControlProps, Field, type FieldTextProps, splitFieldProps, useFieldControl } from "./Field";
import { useControlRef, useRedraw, useUniqueId } from "./hooks";
import { Icon, type IconName } from "./Icon";
import { OptionList, type OptionListProps } from "./OptionList";
import { Popover } from "./Popover";
import type { RootProps } from "./root-props";
import { cutTipAttributes, tipAttributes } from "./Tooltip";

export type { ComboboxOption, OptionGroup };

interface ComboboxBase<Value extends string>
	extends Omit<RootProps<"button">, "type" | "id" | "onClick" | "onKeyDown" | "aria-label" | keyof ControlProps>,
		ControlProps {
	value: Value | "";
	options: ReadonlyArray<ComboboxOption<Value>>;
	/** The status of a group, and whether it folds. */
	groups?: OptionListProps["groups"];
	/** To remember what the user folded: the list starts again each time it opens. */
	onFold?: OptionListProps["onFold"];
	/** Shown while nothing is picked. */
	placeholder?: string;
	/** Adds a search field; its text is the placeholder. On by default from ten options and with `onSearch`. */
	search?: boolean | string;
	/** See `OptionList`: for options that come from somewhere else as one types. Called with "" when the list closes. */
	onSearch?: (query: string) => void;
	status?: OptionListProps["status"];
	/** Takes what was typed when no option has it: the last row of the list is then “Use …”. Adds the search field. */
	allowOther?: boolean;
	size?: Exclude<ButtonSize, "lg">;
	/** Draws a chip of a toolbar instead of a field. */
	chip?: ChipLook;
	/** On the chip. */
	icon?: IconName | VNode;
	/** The chip shows its icon alone; what is picked stays in its name and its tooltip. */
	iconOnly?: boolean;
	disabled?: boolean;
	/** Why it cannot be used for now: its tooltip, read after the hint of the field. */
	disabledReason?: string;
	/** For a list that something else can open too, such as a shortcut. */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	/** Placement and width only. */
	className?: string;
	"aria-label"?: string;
	/** The button that opens the list. */
	ref?: Ref<HTMLButtonElement>;
}

type ComboboxChange<Value extends string> =
	| { emptyLabel?: undefined; onChange: (value: Value) => void }
	| {
			/** Adds a first row that picks nothing, e.g. "Default model". */
			emptyLabel: string | undefined;
			onChange: (value: Value | "") => void;
	  };

export type ComboboxProps<Value extends string = string> = ComboboxBase<Value> & ComboboxChange<Value>;

const SEARCH_FROM = 10;
const LIST_HEIGHT = 360;

interface PopupProps<Value extends string> extends Omit<OptionListProps<Value>, "searchLabel"> {
	anchor: HTMLElement;
	search: boolean | string;
	emptyLabel?: string;
	onClose: () => void;
}

/** The height the box would have with all its options in view. */
function wantedHeight(box: HTMLElement): number {
	const list = box.querySelector(".an-combo__list");
	return box.offsetHeight + (list ? list.scrollHeight - list.clientHeight : 0);
}

function Popup<Value extends string>({
	anchor,
	search,
	emptyLabel,
	options,
	onPick,
	onSearch,
	onFold,
	onClose,
	...list
}: PopupProps<Value | "">): VNode {
	const redraw = useRedraw();
	// Once there, the search stays: its results may be few.
	const hasSearch = useRef(false);
	hasSearch.current ||= !!search;
	const [query, setQuery] = useState("");
	// What comes from somewhere else is not filtered here: "Default" is no result for what was typed.
	const rows = emptyLabel && !(onSearch && query) ? [{ value: "" as const, label: emptyLabel }, ...options] : options;

	const latest = useRef({ query, onSearch });
	latest.current = { query, onSearch };
	useLayoutEffect(
		() => () => {
			if (latest.current.query) latest.current.onSearch?.("");
		},
		[],
	);

	return (
		<Popover
			{...{ anchor, onClose, wantedHeight }}
			label={list.label}
			matchWidth
			maxHeight={LIST_HEIGHT}
			className="an-combo__popup"
		>
			{(close) => (
				<OptionList
					{...list}
					options={rows}
					searchLabel={
						hasSearch.current ? (typeof search === "string" ? search : t("common:actions.search")) : undefined
					}
					onSearch={
						onSearch
							? (next) => {
									setQuery(next);
									onSearch(next);
								}
							: undefined
					}
					onFold={(group, folded) => {
						onFold?.(group, folded);
						// The list has another height, and maybe no more room on this side.
						redraw();
					}}
					onPick={(picked, by) => {
						close();
						onPick(picked, by);
					}}
				/>
			)}
		</Popover>
	);
}

/** One choice in a long or grouped list, with a search. Under ten plain options, use a `Select`. */
export function Combobox<Value extends string = string>({
	value,
	onChange,
	options,
	groups,
	onFold,
	placeholder,
	emptyLabel,
	onSearch,
	allowOther,
	search = !!onSearch || allowOther || options.length >= SEARCH_FROM,
	status,
	size = "md",
	chip,
	icon,
	iconOnly,
	disabled,
	disabledReason,
	open: controlledOpen,
	onOpenChange,
	className,
	id,
	required,
	invalid,
	"aria-describedby": describedBy,
	"aria-label": label,
	focusOnMount,
	ref,
	...rest
}: ComboboxProps<Value>): VNode {
	const { required: isRequired, ...control } = useFieldControl({
		id,
		required,
		invalid,
		"aria-describedby": describedBy,
	});
	const [ownOpen, setOwnOpen] = useState(false);
	const blocked = disabled || !!disabledReason;
	const [triggerRef, controlRef] = useControlRef(ref, focusOnMount);
	const open = (controlledOpen ?? ownOpen) && !blocked && !!triggerRef.current;
	const listId = useUniqueId();
	const redraw = useRedraw();
	// The list hangs from the button, which is not in the page yet when it starts open.
	useLayoutEffect(() => {
		if (controlledOpen) redraw();
	}, []);

	// Options that come from a search do not always hold the one in use.
	const known = useRef(new Map<string, ComboboxOption>()).current;
	const listed = options.find((option) => option.value === value);
	if (listed) known.set(value, listed);
	const selected = listed ?? (value ? known.get(value) : undefined);
	const text = selected?.label ?? (value || emptyLabel || placeholder);

	const setOpen = (next: boolean): void => {
		setOwnOpen(next);
		onOpenChange?.(next);
	};

	const trigger = {
		...rest,
		...control,
		"aria-required": isRequired,
		ref: controlRef,
		role: "combobox",
		"aria-haspopup": "listbox",
		"aria-expanded": open,
		"aria-controls": open ? listId : undefined,
		"aria-label": label,
		"data-value": value,
		disabled,
		onClick: () => setOpen(!open),
		onKeyDown: (event: KeyboardEvent) => {
			if (open || blocked || !(event.key === "ArrowDown" || event.key === "ArrowUp")) return;
			event.preventDefault();
			setOpen(true);
		},
	} as const;
	const popup =
		open && triggerRef.current ? (
			<Popup
				{...{ listId, groups, onFold, emptyLabel, search, onSearch, status, allowOther }}
				options={allowOther && value && !listed ? [{ value, label: text ?? value }, ...options] : options}
				label={label ?? triggerRef.current.labels?.[0]?.textContent ?? undefined}
				anchor={triggerRef.current}
				value={value}
				onPick={(picked) => {
					const option = options.find((each) => each.value === picked);
					if (option) known.set(picked, option);
					(onChange as (value: Value | "") => void)(picked);
					// As a `<select>` does: the form then takes the error of the field away.
					if (!chip) triggerRef.current?.dispatchEvent(new Event("input", { bubbles: true }));
				}}
				onClose={() => setOpen(false)}
			/>
		) : null;

	if (chip) {
		return (
			<>
				<ChipButton {...trigger} {...{ icon, iconOnly, disabledReason, className }} look={chip} popup="listbox">
					{text}
				</ChipButton>
				{popup}
			</>
		);
	}
	const reasonId = `${listId}-reason`;
	return (
		<div className={classNames("an-select", className)}>
			<button
				{...trigger}
				{...(disabledReason ? tipAttributes(disabledReason) : cutTipAttributes(text))}
				{...blockedAttributes({ disabledReason })}
				aria-describedby={classNames(control["aria-describedby"], !!disabledReason && reasonId) || undefined}
				type="button"
				className={classNames(
					"an-input",
					size === "sm" && "an-input--sm",
					!(value || selected || emptyLabel) && "is-placeholder",
				)}
			>
				<span className="an-select__value">{text}</span>
				{selected?.meta ? <span className="an-menu__meta">{selected.meta}</span> : null}
			</button>
			<Icon name="chevron-down" size="sm" />
			{disabledReason ? (
				<span className="sr-only" id={reasonId}>
					{disabledReason}
				</span>
			) : null}
			{popup}
		</div>
	);
}

export type ComboboxFieldProps<Value extends string = string> = Omit<ComboboxBase<Value>, keyof FieldTextProps> &
	FieldTextProps &
	ComboboxChange<Value>;

export function ComboboxField<Value extends string = string>(props: ComboboxFieldProps<Value>): VNode {
	const [field, combobox] = splitFieldProps(props);
	return (
		<Field {...field}>
			<Combobox {...(combobox as ComboboxProps<Value>)} />
		</Field>
	);
}
