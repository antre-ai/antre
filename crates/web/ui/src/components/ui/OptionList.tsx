import type { ComponentChildren, TargetedKeyboardEvent, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import { classNames } from "./class-names";
import {
	type ComboboxOption,
	firstEnabled,
	groupOptions,
	matchOptions,
	moveActive,
	movePage,
} from "./combobox-options";
import { useUniqueId } from "./hooks";
import { Icon } from "./Icon";
import type { RootProps } from "./root-props";
import { isTouch } from "./viewport";

export interface OptionListProps<Value extends string = string> extends RootProps {
	/** Names the list for screen readers. */
	label?: string;
	options: ReadonlyArray<ComboboxOption<Value>>;
	/** The option in use; none in a list of commands. */
	value?: Value;
	onPick: (value: Value) => void;
	/** Adds a search field; this is its placeholder and its name. */
	searchLabel?: string;
	/** For options that come from somewhere else as one types: they are then shown as they are given. */
	onSearch?: (query: string) => void;
	/** Says that the options are loading, or why there are none. "No match" by default. */
	status?: ComponentChildren;
	/** Id of the list itself, for the field that opens it. */
	listId?: string;
	/** Placement only. */
	className?: string;
}

const PAGE = 10;

function activeRow(shown: ReadonlyArray<ComboboxOption>, wanted: string | undefined): number {
	const row = shown.findIndex((option) => option.value === wanted && !option.disabled);
	return row >= 0 ? row : firstEnabled(shown);
}

/**
 * Options to search and pick from, with the focus in the search field. The
 * inside of a `Combobox`, and of a dialog that finds things, like the command
 * palette (`<Dialog bare>`).
 */
export function OptionList<Value extends string = string>({
	label,
	options,
	value,
	onPick,
	searchLabel,
	onSearch,
	status,
	listId,
	className,
	...rest
}: OptionListProps<Value>): VNode {
	const ownId = useUniqueId();
	const id = listId ?? ownId;
	const [query, setQuery] = useState("");
	const shown = onSearch ? options : matchOptions(options, query);
	// A value and not a row: options may arrive or change while the list is open.
	const [reached, setReached] = useState<Value | null>(null);
	const active = activeRow(shown, reached ?? (query ? undefined : value));
	const activeValue = shown[active]?.value;
	const [byKey, setByKey] = useState(false);
	const listRef = useRef<HTMLDivElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const hasSearch = !!searchLabel;

	// Again when the search comes with the options, after the list has opened.
	useLayoutEffect(() => {
		// On touch the keyboard would cover the options before the user has seen them.
		const target = isTouch() ? listRef.current : (searchRef.current ?? listRef.current);
		target?.focus({ preventScroll: true });
	}, [hasSearch]);

	const rowId = (index: number): string => `${id}-${index}`;
	useLayoutEffect(() => {
		document.getElementById(rowId(active))?.scrollIntoView({ block: "nearest" });
	}, [active, activeValue]);

	const onKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>): void => {
		rest.onKeyDown?.(event);
		if (event.isComposing || event.defaultPrevented) return;
		const moves: Record<string, () => number> = {
			ArrowDown: () => moveActive(shown, active, 1),
			ArrowUp: () => moveActive(shown, active, -1),
			PageDown: () => movePage(shown, active, PAGE),
			PageUp: () => movePage(shown, active, -PAGE),
			// In the search field these two move the caret.
			...(!hasSearch && {
				Home: () => firstEnabled(shown),
				End: () => moveActive(shown, shown.length, -1),
			}),
		};
		const move = moves[event.key];
		if (move) {
			event.preventDefault();
			setReached(shown[move()]?.value ?? null);
			setByKey(true);
		} else if (event.key === "Enter" || (event.key === " " && !hasSearch)) {
			event.preventDefault();
			const option = shown[active];
			if (option && !option.disabled) onPick(option.value);
		}
	};

	const search = (next: string): void => {
		setQuery(next);
		onSearch?.(next);
		setReached(null);
	};

	const activeId = shown[active] ? rowId(active) : undefined;
	let index = -1;
	return (
		<div {...rest} className={classNames("an-combo", className)} onKeyDown={onKeyDown}>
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
				aria-activedescendant={activeId}
				tabIndex={-1}
				className="an-combo__list"
				// A press on a title or on an option that cannot be picked must not take the focus from the search.
				onMouseDown={(event) => event.preventDefault()}
			>
				{groupOptions(shown).map((group) => (
					// biome-ignore lint/a11y/useSemanticElements: a <fieldset> is not allowed in a listbox.
					<div key={group.options[0].value} role="group" aria-label={group.name}>
						{group.name ? (
							<div className="an-menu__group" aria-hidden="true">
								{group.name}
							</div>
						) : null}
						{group.options.map((option) => {
							index += 1;
							const at = index;
							return (
								<OptionRow
									key={option.value}
									id={rowId(at)}
									option={option}
									selected={option.value === value}
									active={at === active}
									byKey={byKey}
									onReach={() => {
										setByKey(false);
										setReached(option.value);
									}}
									onPick={() => onPick(option.value)}
								/>
							);
						})}
					</div>
				))}
			</div>
			<div className="an-combo__none" role="status">
				{status || (shown.length === 0 ? t("common:labels.noMatches") : null)}
			</div>
		</div>
	);
}

interface OptionRowProps {
	id: string;
	option: ComboboxOption;
	selected: boolean;
	active: boolean;
	byKey: boolean;
	onReach: () => void;
	onPick: () => void;
}

function OptionRow({ id, option, selected, active, byKey, onReach, onPick }: OptionRowProps): VNode {
	const { icon, disabled } = option;
	return (
		<div
			id={id}
			role="option"
			tabIndex={-1}
			aria-selected={selected}
			aria-disabled={disabled || undefined}
			data-value={option.value}
			className={classNames("an-menu__item", active && "is-active", active && byKey && "is-key")}
			onPointerMove={disabled || (active && !byKey) ? undefined : onReach}
			onClick={disabled ? undefined : onPick}
		>
			{typeof icon === "string" ? <Icon name={icon} size="sm" /> : icon}
			<span className="an-menu__text">
				<span>{option.label}</span>
				{option.description ? <span className="an-menu__description">{option.description}</span> : null}
			</span>
			{option.badges}
			{option.meta ? <span className="an-menu__meta">{option.meta}</span> : null}
			{selected ? <Icon name="check" size="sm" className="an-menu__check" /> : null}
		</div>
	);
}
