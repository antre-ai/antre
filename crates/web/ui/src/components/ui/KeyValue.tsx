import type { ComponentChildren, VNode } from "preact";
import { t } from "../../i18n";
import { CopyButton } from "./CopyButton";
import { classNames } from "./class-names";
import type { RootProps } from "./root-props";

export interface KeyValueItem {
	label: string;
	value: ComponentChildren;
	/** Ids, paths, versions. */
	mono?: boolean;
	/** Adds a button that copies this text. It stays beside the value, whose lines break before it. */
	copy?: string;
}

interface KeyValueProps extends RootProps<"dl"> {
	items: ReadonlyArray<KeyValueItem>;
	className?: string;
}

/** Facts about one thing, read and not edited. */
export function KeyValue({ items, className, ...rest }: KeyValueProps): VNode {
	return (
		<dl {...rest} className={classNames("an-facts", className)}>
			{items.map((item) => (
				<div key={item.label} className="an-facts__row">
					<dt>{item.label}</dt>
					<dd className={classNames(item.mono && "an-mono", item.copy && "is-copied") || undefined}>
						{item.copy ? (
							<>
								<div className="an-facts__value">{item.value}</div>
								<CopyButton iconOnly text={item.copy} label={`${t("common:actions.copy")} ${item.label}`} />
							</>
						) : (
							item.value
						)}
					</dd>
				</div>
			))}
		</dl>
	);
}

interface StatProps extends RootProps {
	label: string;
	value: ComponentChildren;
	/** What the figure is made of, or how it changed. */
	detail?: ComponentChildren;
	tone?: "default" | "warn" | "error";
	className?: string;
}

/** One figure of a dashboard. */
export function Stat({ label, value, detail, tone = "default", className, ...rest }: StatProps): VNode {
	return (
		<div {...rest} className={classNames("an-stat", tone !== "default" && `an-stat--${tone}`, className)}>
			<div className="an-stat__label">{label}</div>
			<div className="an-stat__value">{value}</div>
			{detail ? <div className="an-hint">{detail}</div> : null}
		</div>
	);
}
