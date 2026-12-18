import type { ComponentChildren, VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { classNames } from "./class-names";
import { Icon, type IconName } from "./Icon";
import type { RootProps } from "./root-props";
import { type Activation, rovingGroup } from "./roving";

export interface Tab<Id extends string = string> {
	id: Id;
	label: string;
	/** Not part of the name of the tab. */
	count?: string | number;
	icon?: IconName;
	disabled?: boolean;
}

export interface TabBarProps<Id extends string = string> extends RootProps {
	/** Names the group for screen readers. */
	label: string;
	tabs: ReadonlyArray<Tab<Id>>;
	active: Id;
	onChange: (id: Id) => void;
	/** Prefix of the tab and panel ids; pass the same one to `TabPanel`. */
	idBase?: string;
	/** `manual` when showing a panel is slow: the arrows then only move. */
	activation?: Activation;
	/** Placement only. */
	className?: string;
}

/** Sibling views of one thing. The row scrolls sideways when the tabs do not fit. */
export function TabBar<Id extends string = string>({
	label,
	tabs,
	active,
	onChange,
	idBase,
	activation,
	className,
	...rest
}: TabBarProps<Id>): VNode {
	const ref = useRef<HTMLDivElement>(null);
	const items = tabs.map((tab) => ({ value: tab.id, disabled: tab.disabled }));
	const group = rovingGroup({ items, current: active, onReach: onChange, activation });

	useEffect(() => {
		const bar = ref.current;
		const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
		if (!(bar && tab)) return;
		// scrollIntoView would also scroll the page.
		const { left, right } = tab.getBoundingClientRect();
		const box = bar.getBoundingClientRect();
		if (left < box.left) bar.scrollLeft -= box.left - left;
		else if (right > box.right) bar.scrollLeft += right - box.right;
	}, [active]);

	return (
		<div
			{...rest}
			ref={ref}
			role="tablist"
			aria-label={label}
			className={classNames("an-tabs", className)}
			onKeyDown={group.onKeyDown}
		>
			{tabs.map((tab) => {
				const selected = tab.id === active;
				return (
					<button
						key={tab.id}
						type="button"
						role="tab"
						id={idBase ? `${idBase}-tab-${tab.id}` : undefined}
						aria-controls={idBase && selected ? `${idBase}-panel-${tab.id}` : undefined}
						aria-selected={selected}
						tabIndex={group.tabIndex(tab.id)}
						disabled={tab.disabled}
						data-value={tab.id}
						className={classNames("an-tab", selected && "is-active")}
						onClick={() => onChange(tab.id)}
					>
						{tab.icon ? <Icon name={tab.icon} size="sm" /> : null}
						{tab.label}
						{tab.count === undefined ? null : (
							<span className="an-count" aria-hidden="true">
								{tab.count}
							</span>
						)}
					</button>
				);
			})}
		</div>
	);
}

interface TabPanelProps extends RootProps {
	idBase: string;
	tab: string;
	/** Keeps a panel mounted but out of sight: a terminal, a live page. */
	hidden?: boolean;
	className?: string;
	children: ComponentChildren;
}

/** The view of a tab. Render only the active one, unless it must stay mounted. */
export function TabPanel({ idBase, tab, hidden, className, children, ...rest }: TabPanelProps): VNode {
	return (
		<div
			{...rest}
			role="tabpanel"
			id={`${idBase}-panel-${tab}`}
			aria-labelledby={`${idBase}-tab-${tab}`}
			hidden={hidden}
			className={className}
		>
			{children}
		</div>
	);
}
