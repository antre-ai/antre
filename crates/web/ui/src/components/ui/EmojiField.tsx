import type { Ref, TargetedKeyboardEvent, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { targetValue } from "../../typed-events";
import { classNames } from "./class-names";
import { EMOJI } from "./emoji";
import { Field, type FieldTextProps, splitFieldProps, useFieldControl, useFieldGroup } from "./Field";
import { useControlRef, useUniqueId } from "./hooks";
import { Icon } from "./Icon";
import { Popover } from "./Popover";
import type { RootProps } from "./root-props";

const COLUMNS = 8;
/** All the rows and the text field, with the sizes of touch. */
const LIST_HEIGHT = 420;

const MOVES: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS };

interface EmojiProps extends Omit<RootProps<"button">, "type" | "id" | "onClick"> {
	value: string;
	/** Also while another emoji is being typed. */
	onChange: (emoji: string) => void;
	/** The emoji used while nothing is picked, drawn faint. A smile says that there is none. */
	placeholder?: string;
	disabled?: boolean;
	focusOnMount?: boolean;
	ref?: Ref<HTMLButtonElement>;
}

interface EmojiListProps {
	value: string;
	label?: string;
	onPick: (emoji: string) => void;
	onType: (emoji: string) => void;
	/** The typed emoji is the one. */
	onDone: () => void;
}

function EmojiList({ value, label, onPick, onType, onDone }: EmojiListProps): VNode {
	const gridRef = useRef<HTMLDivElement>(null);
	const [tabStop, setTabStop] = useState(Math.max(0, EMOJI.indexOf(value)));
	useLayoutEffect(() => {
		(gridRef.current?.children[tabStop] as HTMLElement | undefined)?.focus({ preventScroll: true });
	}, []);
	const onKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>): void => {
		const step = MOVES[event.key];
		if (!step) return;
		event.preventDefault();
		const cell = event.currentTarget.children[tabStop + step] as HTMLElement | undefined;
		if (!cell) return;
		cell.focus();
		setTabStop(tabStop + step);
	};
	return (
		<>
			<div ref={gridRef} role="radiogroup" aria-label={label} className="an-emoji__grid" onKeyDown={onKeyDown}>
				{EMOJI.map((emoji, index) => (
					// biome-ignore lint/a11y/useSemanticElements: a radio input picks as soon as the arrows reach it.
					<button
						key={emoji}
						type="button"
						role="radio"
						aria-checked={emoji === value}
						tabIndex={index === tabStop ? 0 : -1}
						onClick={() => onPick(emoji)}
					>
						{emoji}
					</button>
				))}
			</div>
			<input
				type="text"
				className="an-input an-input--sm"
				aria-label={t("common:emoji.other")}
				placeholder={t("common:emoji.other")}
				autoComplete="off"
				value={EMOJI.includes(value) ? "" : value}
				onInput={(event) => onType(targetValue(event))}
				// So that a new emoji replaces the one that is there.
				onFocus={(event) => event.currentTarget.select()}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || event.isComposing) return;
					// Else it submits the form around the field.
					event.preventDefault();
					onDone();
				}}
			/>
		</>
	);
}

function EmojiButton({ value, onChange, placeholder, disabled, focusOnMount, ref: given, ...rest }: EmojiProps): VNode {
	const { required: _, ...control } = useFieldControl({});
	const naming = useFieldGroup(undefined);
	const valueId = useUniqueId();
	const [open, setOpen] = useState(false);
	const [ref, controlRef] = useControlRef(given, focusOnMount);
	const shown = open && !disabled && !!ref.current;
	const name = ref.current?.labels?.[0]?.textContent ?? undefined;
	return (
		<div className="an-select an-emoji">
			<button
				{...rest}
				{...control}
				ref={controlRef}
				type="button"
				className="an-input"
				aria-labelledby={classNames(naming["aria-labelledby"], valueId)}
				aria-haspopup="dialog"
				aria-expanded={shown}
				disabled={disabled}
				onClick={() => setOpen(!open)}
			>
				{value ? null : (
					<span className="an-emoji__value is-placeholder" aria-hidden="true">
						{placeholder || <Icon name="smile" />}
					</span>
				)}
				<span id={valueId} className={value ? "an-emoji__value" : "sr-only"}>
					{value || t("common:emoji.none")}
				</span>
			</button>
			<Icon name="chevron-down" size="sm" />
			{shown && ref.current ? (
				<Popover
					anchor={ref.current}
					label={name}
					role="dialog"
					onClose={() => setOpen(false)}
					maxHeight={LIST_HEIGHT}
					className="an-emoji__popup"
				>
					{(close) => (
						<EmojiList
							value={value}
							label={name}
							onType={onChange}
							onDone={close}
							onPick={(emoji) => {
								close();
								onChange(emoji);
							}}
						/>
					)}
				</Popover>
			) : null}
		</div>
	);
}

/** The emoji of an agent or a person: one of a set, or any other typed. */
export function EmojiField(props: EmojiProps & Omit<FieldTextProps, "layout">): VNode {
	const [field, emoji] = splitFieldProps(props);
	return (
		<Field {...field}>
			<EmojiButton {...emoji} />
		</Field>
	);
}
