import type { RefObject, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { CopyButton } from "./CopyButton";
import { classNames } from "./class-names";
import type { RootProps } from "./root-props";

export interface CodeBlockProps extends RootProps {
	/** What it is: "Install command". Names the copy button, and the box for screen readers. */
	label: string;
	text: string;
	/** Writes `label` above the code, when nothing beside it says the same. */
	showLabel?: boolean;
	/** Breaks long lines, for a command or an error; they scroll sideways otherwise. */
	wrap?: boolean;
	/** For what nobody pastes, such as an answer to read. */
	copy?: boolean;
	/** Placement only. A `max-h-*` makes a long text scroll inside. */
	className?: string;
}

/** Whether a box has more than it shows: the keyboard must then be able to reach it, and only then. */
function useScrolls(box: RefObject<HTMLElement | null>): boolean {
	const [scrolls, setScrolls] = useState(false);
	const measure = (): void => {
		const { current: element } = box;
		if (!element) return;
		setScrolls(element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight);
	};
	useLayoutEffect(measure);
	useLayoutEffect(() => {
		const observer = new ResizeObserver(measure);
		if (box.current) observer.observe(box.current);
		return () => observer.disconnect();
	}, []);
	return scrolls;
}

/**
 * A command, a piece of JSON or an output of several lines, to read and to
 * copy. One short value is a `CopyField`; code written by an agent is drawn,
 * with its colours, by `src/markdown/`.
 */
export function CodeBlock({ label, text, showLabel, wrap, copy = true, className, ...rest }: CodeBlockProps): VNode {
	const textRef = useRef<HTMLPreElement>(null);
	const scrolls = useScrolls(textRef);
	const button = copy ? <CopyButton iconOnly text={text} label={`${t("common:actions.copy")} ${label}`} /> : null;
	return (
		<div {...rest} className={classNames("an-code-block", wrap && "an-code-block--wraps", className)}>
			{showLabel ? (
				<div className="an-code-block__head">
					<span>{label}</span>
					{button}
				</div>
			) : null}
			<div className="an-code-block__body">
				{/* biome-ignore lint/a11y/useSemanticElements: a <fieldset> is for controls. */}
				<pre
					ref={textRef}
					className="an-code-block__text"
					role="group"
					aria-label={label}
					tabIndex={scrolls ? 0 : undefined}
				>
					{text}
				</pre>
				{showLabel ? null : button}
			</div>
		</div>
	);
}
