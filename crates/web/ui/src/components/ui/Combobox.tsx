import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import type { ButtonSize } from "./button-class";
import { ChipButton, type ChipLook } from "./Chip";
import { classNames } from "./class-names";
import type { ComboboxOption } from "./combobox-options";
import { type ControlProps, Field, type FieldTextProps, splitFieldProps, useFieldControl } from "./Field";
import { useRedraw, useUniqueId } from "./hooks";
import { Icon, type IconName } from "./Icon";
import { useLayer } from "./layers";
import { OptionList, type OptionListProps } from "./OptionList";
import { type HangingPlace, hangPopover } from "./place";
import type { RootProps } from "./root-props";
import { isPhone } from "./viewport";

export type { ComboboxOption };

interface ComboboxBase<Value extends string>
	extends Omit<RootProps<"button">, "type" | "id" | "onClick" | "onKeyDown" | "aria-label" | keyof ControlProps>,
		ControlProps {
	value: Value | "";
	options: ReadonlyArray<ComboboxOption<Value>>;
	/** Shown while nothing is picked. */
	placeholder?: string;
	/** Adds a search field; its text is the placeholder. On by default from ten options and with `onSearch`. */
	search?: boolean | string;
	/** See `OptionList`: for options that come from somewhere else as one types. Called with "" when the list closes. */
	onSearch?: (query: string) => void;
	status?: OptionListProps["status"];
	size?: Exclude<ButtonSize, "lg">;
	/** Draws a chip of a toolbar instead of a field. */
	chip?: ChipLook;
	/** On the chip. */
	icon?: IconName;
	disabled?: boolean;
	/** Why it cannot be used for now. On a chip only: a field says it in its hint. */
	disabledReason?: string;
	/** For a list that something else can open too, such as a shortcut. */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	/** Placement and width only. */
	className?: string;
	"aria-label"?: string;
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
	return Math.min(LIST_HEIGHT, box.offsetHeight + (list ? list.scrollHeight - list.clientHeight : 0));
}

function Popup<Value extends string>({
	anchor,
	search,
	emptyLabel,
	options,
	onPick,
	onSearch,
	onClose,
	...list
}: PopupProps<Value | "">): VNode {
	const [sheet] = useState(isPhone);
	const [place, setPlace] = useState<HangingPlace | null>(null);
	const boxRef = useRef<HTMLDivElement>(null);
	const pressedOutside = useRef(false);
	// Once there, the search stays: its results may be few.
	const hasSearch = useRef(false);
	hasSearch.current ||= !!search;
	const [query, setQuery] = useState("");
	// What comes from somewhere else is not filtered here: "Default" is no result for what was typed.
	const rows = emptyLabel && !(onSearch && query) ? [{ value: "" as const, label: emptyLabel }, ...options] : options;

	const close = (): void => {
		const focused = document.activeElement;
		// A click on something else has already put the focus where the user wanted.
		if (focused === document.body || boxRef.current?.contains(focused)) anchor.focus({ preventScroll: true });
		onClose();
	};
	const latest = useRef({ close, query, onSearch });
	latest.current = { close, query, onSearch };

	useLayer(true, {
		onEscape: close,
		onTab: (event) => {
			event.preventDefault();
			close();
		},
	});

	const hang = (): void => {
		const box = boxRef.current;
		if (sheet || !box) return;
		const size = { width: box.offsetWidth, height: wantedHeight(box) };
		setPlace((current) => hangPopover(anchor.getBoundingClientRect(), size, current?.side));
	};
	useLayoutEffect(hang, [options, list.status]);

	useLayoutEffect(
		() => () => {
			// Closed by its owner, or because the control was blocked meanwhile.
			if (boxRef.current?.contains(document.activeElement)) anchor.focus({ preventScroll: true });
			if (latest.current.query) latest.current.onSearch?.("");
		},
		[],
	);

	useEffect(() => {
		if (sheet) return;
		const openedAt = anchor.getBoundingClientRect();
		// A scroll that ends just after the click must not close the list: only one that moves the field away.
		const onScroll = (event: Event): void => {
			if (boxRef.current?.contains(event.target as Node)) return;
			if (Math.abs(anchor.getBoundingClientRect().top - openedAt.top) > 2) latest.current.close();
		};
		window.addEventListener("scroll", onScroll, true);
		// Not a reason to close: on a tablet, the keyboard of the search resizes the window.
		window.addEventListener("resize", hang);
		return () => {
			window.removeEventListener("scroll", onScroll, true);
			window.removeEventListener("resize", hang);
		};
	}, []);

	const hanging = {
		minWidth: `${anchor.offsetWidth}px`,
		maxHeight: `${Math.min(LIST_HEIGHT, place?.maxHeight ?? LIST_HEIGHT)}px`,
		left: `${place?.left ?? 0}px`,
		[place?.side === "above" ? "bottom" : "top"]: `${place?.offset ?? 0}px`,
		// Not `visibility`: the search field takes the focus before the list has its place.
		opacity: place ? undefined : 0,
	};
	return (
		<div
			className={classNames("an-menu-layer", sheet && "an-menu-layer--sheet")}
			onMouseDown={(event) => {
				pressedOutside.current = event.target === event.currentTarget;
			}}
			onClick={(event) => {
				// Selecting the text of the search may end outside, but did not start there.
				if (pressedOutside.current && event.target === event.currentTarget) close();
			}}
		>
			<div
				ref={boxRef}
				className={sheet ? "an-sheet an-combo__popup" : "an-menu an-combo__popup"}
				style={sheet ? undefined : hanging}
			>
				{sheet && list.label ? <div className="an-sheet__title">{list.label}</div> : null}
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
					onPick={(picked) => {
						close();
						onPick(picked);
					}}
				/>
			</div>
		</div>
	);
}

/** One choice in a long or grouped list, with a search. Under ten plain options, use a `Select`. */
export function Combobox<Value extends string = string>({
	value,
	onChange,
	options,
	placeholder,
	emptyLabel,
	onSearch,
	search = !!onSearch || options.length >= SEARCH_FROM,
	status,
	size = "md",
	chip,
	icon,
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
	const triggerRef = useRef<HTMLButtonElement>(null);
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
		ref: triggerRef,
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
				{...{ listId, options, emptyLabel, search, onSearch, status }}
				label={label ?? triggerRef.current.labels?.[0]?.textContent ?? undefined}
				anchor={triggerRef.current}
				value={value}
				onPick={(picked) => {
					const option = options.find((each) => each.value === picked);
					if (option) known.set(picked, option);
					(onChange as (value: Value | "") => void)(picked);
				}}
				onClose={() => setOpen(false)}
			/>
		) : null;

	if (chip) {
		return (
			<>
				<ChipButton {...trigger} {...{ icon, disabledReason, className }} look={chip} popup="listbox">
					{text}
				</ChipButton>
				{popup}
			</>
		);
	}
	return (
		<div className={classNames("an-select", className)}>
			<button
				{...trigger}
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
