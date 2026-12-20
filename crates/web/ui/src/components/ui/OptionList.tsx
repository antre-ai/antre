import type { ComponentChildren, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import { classNames } from "./class-names";
import {
	type ComboboxOption,
	cycleActive,
	firstEnabled,
	matchOptions,
	moveActive,
	movePage,
	type OptionGroup,
	optionKey,
	type Row,
	rowOf,
	showGroups,
	titleKey,
} from "./combobox-options";
import { useUniqueId } from "./hooks";
import { Icon } from "./Icon";
import type { RootProps } from "./root-props";
import { cutTipAttributes } from "./Tooltip";
import { raisesScreenKeyboard } from "./viewport";

/** What picked an option: some commands run on Enter and are only completed by Tab. */
export type PickedBy = "click" | "Enter" | "Tab";

export interface OptionListProps<Value extends string = string> extends RootProps {
	/** Names the list for screen readers. */
	label?: string;
	options: ReadonlyArray<ComboboxOption<Value>>;
	/** The status of a group, and whether it folds. A group without one shows its title only. */
	groups?: ReadonlyArray<OptionGroup>;
	/** To remember what the user folded for the next time: the list itself forgets it when it closes. */
	onFold?: (group: string, folded: boolean) => void;
	/** The option in use; none in a list of commands. */
	value?: Value;
	onPick: (value: Value, by: PickedBy) => void;
	/** Adds a search field; this is its placeholder and its name. */
	searchLabel?: string;
	/** For options that come from somewhere else as one types: they are then shown as they are given. */
	onSearch?: (query: string) => void;
	/** Says that the options are loading, or why there are none. "No match" by default. */
	status?: ComponentChildren;
	/** Adds “Use …” after the options, to pick what was typed when no option is called that. */
	allowOther?: boolean;
	/** Id of the list itself, for the field that opens it. */
	listId?: string;
	/**
	 * A field somewhere else that keeps the focus and drives the list: its arrows move, its Enter and its Tab pick.
	 * See `FieldOptions`, which also places the list.
	 */
	field?: HTMLElement;
	/**
	 * With `field`: `false` highlights nothing until an arrow does, so that Enter still sends what was typed. Tab
	 * completes it with the first option.
	 */
	preselect?: boolean;
	/** Placement only. */
	className?: string;
}

const PAGE = 10;

/** Says on the field which row is highlighted: the focus, which a screen reader follows, never leaves the field. */
function useFieldAttributes(field: HTMLElement | undefined, listId: string, activeId: string | undefined): void {
	useLayoutEffect(() => {
		if (!field) return;
		const given = { "aria-controls": listId, "aria-autocomplete": "list", "aria-haspopup": "listbox" };
		for (const [name, value] of Object.entries(given)) field.setAttribute(name, value);
		return () => {
			for (const name of [...Object.keys(given), "aria-activedescendant"]) field.removeAttribute(name);
		};
	}, [field, listId]);
	useLayoutEffect(() => {
		if (activeId) field?.setAttribute("aria-activedescendant", activeId);
		else field?.removeAttribute("aria-activedescendant");
	}, [field, activeId]);
}

interface FieldEvents {
	/** Whether the key was for the list. */
	onKey: (event: KeyboardEvent) => boolean;
	onInput: () => void;
}

/** Listens before the field's own handlers: the Enter that picks must not also send the message. */
function useFieldEvents(field: HTMLElement | undefined, events: FieldEvents): void {
	const latest = useRef(events);
	latest.current = events;
	useLayoutEffect(() => {
		if (!field) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (!latest.current.onKey(event)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		const onInput = (): void => latest.current.onInput();
		field.addEventListener("keydown", onKeyDown, true);
		field.addEventListener("input", onInput);
		return () => {
			field.removeEventListener("keydown", onKeyDown, true);
			field.removeEventListener("input", onInput);
		};
	}, [field]);
}

/**
 * Options to search and pick from, with the focus in the search field. The
 * inside of a `Combobox`, and of a dialog that finds things, like the command
 * palette (`<Dialog bare>`).
 */
export function OptionList<Value extends string = string>({
	label,
	options,
	groups,
	onFold,
	value,
	onPick,
	searchLabel,
	onSearch,
	status,
	allowOther,
	listId,
	field,
	preselect = true,
	className,
	...rest
}: OptionListProps<Value>): VNode {
	const ownId = useUniqueId();
	const id = listId ?? ownId;
	const [query, setQuery] = useState("");
	const [folds, setFolds] = useState<Partial<Record<string, boolean>>>({});
	const found = onSearch ? options : matchOptions(options, query);
	const typed = query.trim() as Value;
	const isOther = allowOther && typed && !options.some(({ value: known, label }) => known === typed || label === typed);
	const matching = isOther ? [...found, { value: typed, label: t("common:labels.useTyped", { value: typed }) }] : found;
	const shown = showGroups(matching, groups, (group, inside) => {
		if (query || group.folded === undefined) return undefined;
		const folded = folds[group.name] ?? group.folded;
		return folded === "auto" ? !inside.some((option) => option.value === value) : folded;
	});
	const rows = shown.flatMap((group) => (group.title ? [group.title, ...group.rows] : group.rows));
	const places = new Map(rows.map((row, index) => [row, index]));
	// A key and not a row: options may arrive or change while the list is open.
	const [reached, setReached] = useState<string | null>(null);
	const used = query ? undefined : matching.find((option) => option.value === value);
	const isReached = rows.some((row) => row.key === reached);
	const marksUsed = rows.some((row) => row.option && row.option.value === value);
	// In a folded group, the title stands for the option in use: Enter must not pick another one.
	const start = [used && optionKey(used.value), used?.group && titleKey(used.group)];
	const active = preselect || isReached ? rowOf(rows, reached, ...start) : -1;
	const activeKey = rows[active]?.key;
	const [byKey, setByKey] = useState(false);
	const listRef = useRef<HTMLDivElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const hasSearch = !!searchLabel;

	// Again when the search comes with the options, after the list has opened.
	useLayoutEffect(() => {
		if (field) return;
		// The keyboard of the screen would cover the options before the user has seen them.
		const target = raisesScreenKeyboard() ? listRef.current : (searchRef.current ?? listRef.current);
		target?.focus({ preventScroll: true });
	}, [hasSearch]);

	const rowId = (index: number): string => `${id}-${index}`;
	useLayoutEffect(() => {
		document.getElementById(rowId(active))?.scrollIntoView({ block: "nearest" });
	}, [active, activeKey]);

	const fold = (name: string, folded: boolean): void => {
		setFolds({ ...folds, [name]: folded });
		setReached(titleKey(name));
		onFold?.(name, folded);
	};

	const pick = (index: number, by: PickedBy): void => {
		const row = rows[index];
		if (!row || row.disabled || row.blocked) return;
		if (row.option) onPick(row.option.value, by);
		else {
			const group = shown.find((each) => each.title === row);
			if (group?.name) fold(group.name, !group.folded);
		}
	};

	/** The keys that pick: in a text, the space bar writes. */
	const pickingKey = (key: string): PickedBy | undefined => {
		if (key === "Enter" || (key === " " && !(field || hasSearch))) return "Enter";
		return field && key === "Tab" ? "Tab" : undefined;
	};

	/** Whether the key was for the list. */
	const onKey = (event: KeyboardEvent): boolean => {
		if (event.isComposing || event.defaultPrevented) return false;
		const step = field ? cycleActive : moveActive;
		const moves: Record<string, () => number> = {
			ArrowDown: () => step(rows, active, 1),
			ArrowUp: () => step(rows, active, -1),
			PageDown: () => movePage(rows, active, PAGE),
			PageUp: () => movePage(rows, active, -PAGE),
			// In a text these two move the caret.
			...(!(hasSearch || field) && {
				Home: () => firstEnabled(rows),
				End: () => moveActive(rows, rows.length, -1),
			}),
		};
		const modified = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
		// With a modifier, a key of a text is for the text.
		if (field && modified) return false;
		const move = moves[event.key];
		if (move) {
			setReached(rows[move()]?.key ?? null);
			setByKey(true);
			return true;
		}
		const by = pickingKey(event.key);
		if (!by) return false;
		const index = active < 0 && by === "Tab" ? rowOf(rows) : active;
		if (field && index < 0) return false;
		pick(index, by);
		return true;
	};

	const search = (next: string): void => {
		setQuery(next);
		onSearch?.(next);
		setReached(null);
	};

	const activeId = rows[active] ? rowId(active) : undefined;
	useFieldAttributes(field, id, activeId);
	useFieldEvents(field, { onKey, onInput: () => setReached(null) });

	const rowState = (row: Row<Value>): RowState => {
		const index = places.get(row) ?? -1;
		return {
			id: rowId(index),
			active: index === active,
			byKey,
			// While one types, the list may open under a mouse that rests: Enter must not depend on it.
			onReach: field
				? undefined
				: () => {
						setByKey(false);
						setReached(row.key);
					},
			onPick: () => pick(index, "click"),
		};
	};

	return (
		<div
			{...rest}
			className={classNames("an-combo", className)}
			onKeyDown={(event) => {
				rest.onKeyDown?.(event);
				// A button in the status has its own Enter.
				if (event.target instanceof Element && event.target.closest("button, a")) return;
				if (onKey(event)) event.preventDefault();
			}}
		>
			{searchLabel ? (
				<div className="an-combo__search">
					<Icon name="search" size="sm" />
					<input
						ref={searchRef}
						type="text"
						role="combobox"
						aria-label={searchLabel}
						aria-expanded="true"
						aria-autocomplete="list"
						aria-controls={id}
						aria-activedescendant={activeId}
						autoComplete="off"
						spellcheck={false}
						placeholder={searchLabel}
						// The list is as wide as its options, which may all be shorter than this text.
						size={Math.max(20, searchLabel.length)}
						value={query}
						onInput={(event) => search(targetValue(event))}
					/>
				</div>
			) : null}
			<div
				ref={listRef}
				id={id}
				role="listbox"
				aria-label={label}
				aria-activedescendant={field ? undefined : activeId}
				tabIndex={-1}
				className="an-combo__list"
				// A press on a title or on an option that cannot be picked must not take the focus from the search.
				onMouseDown={(event) => event.preventDefault()}
			>
				{shown.map(({ key, name, status: state, folded, title, rows: inside }) => (
					// biome-ignore lint/a11y/useSemanticElements: a <fieldset> is not allowed in a listbox.
					<div key={key} role="group" aria-label={name && state ? `${name}, ${state}` : name}>
						{title && name ? (
							<FoldingTitle {...rowState(title)} name={name} status={state} folded={!!folded} />
						) : name ? (
							<div className="an-menu__group" aria-hidden="true">
								<span>{name}</span>
								{state ? <span className="an-menu__status">{state}</span> : null}
							</div>
						) : null}
						{inside.map((row) =>
							row.option ? (
								<OptionRow
									key={row.key}
									{...rowState(row)}
									option={row.option}
									disabled={row.disabled || row.blocked}
									used={row.option.value === value}
									marksUsed={marksUsed}
								/>
							) : null,
						)}
					</div>
				))}
			</div>
			<div className="an-combo__none" role="status">
				{status || (matching.length === 0 ? t("common:labels.noMatches") : null)}
			</div>
		</div>
	);
}

interface RowState {
	id: string;
	active: boolean;
	byKey: boolean;
	/** The mouse moves over it. */
	onReach?: () => void;
	onPick: () => void;
}

function rowClass(base: string, { active, byKey }: RowState): string {
	return classNames(base, active && "is-active", active && byKey && "is-key");
}

interface FoldingTitleProps extends RowState {
	name: string;
	status?: string;
	folded: boolean;
}

/** An option for screen readers: a list of options may hold nothing else that acts. */
function FoldingTitle({ name, status, folded, ...row }: FoldingTitleProps): VNode {
	return (
		<div
			id={row.id}
			role="option"
			tabIndex={-1}
			aria-selected={false}
			className={rowClass("an-menu__group an-menu__group--folds", row)}
			onPointerMove={row.active && !row.byKey ? undefined : row.onReach}
			onClick={row.onPick}
		>
			<span>{name}</span>
			{status ? <span className="an-menu__status">{status}</span> : null}
			<span className="sr-only">{folded ? t("common:labels.folded") : t("common:labels.unfolded")}</span>
			<Icon name={folded ? "chevron-right" : "chevron-down"} size="sm" />
		</div>
	);
}

interface OptionRowProps extends RowState {
	option: ComboboxOption;
	disabled: boolean;
	/** The option in use, among several or in another list. */
	used: boolean;
	/** Whether the list shows the option in use. */
	marksUsed: boolean;
}

function OptionRow({ option, disabled, used, marksUsed, ...row }: OptionRowProps): VNode {
	const { icon, suffix, description, disabledReason, badges, meta } = option;
	return (
		<div
			id={row.id}
			role="option"
			tabIndex={-1}
			// In a list of commands nothing is in use: "not selected" on the highlighted one would say that Enter ignores it.
			aria-selected={marksUsed ? used : row.active}
			aria-disabled={disabled || undefined}
			data-value={option.value}
			className={rowClass("an-menu__item", row)}
			onPointerMove={disabled || (row.active && !row.byKey) ? undefined : row.onReach}
			onClick={disabled ? undefined : row.onPick}
		>
			{typeof icon === "string" ? <Icon name={icon} size="sm" /> : icon}
			<span className="an-menu__text">
				<span>
					{option.label}
					{suffix ? <span className="an-menu__suffix"> {suffix}</span> : null}
				</span>
				{description ? <span className="an-menu__description">{description}</span> : null}
				{disabledReason ? <span className="an-menu__reason">{disabledReason}</span> : null}
			</span>
			{badges}
			{meta ? (
				<span className="an-menu__meta" {...cutTipAttributes(meta)}>
					{meta}
				</span>
			) : null}
			{used ? <Icon name="check" size="sm" className="an-menu__check" /> : null}
		</div>
	);
}
