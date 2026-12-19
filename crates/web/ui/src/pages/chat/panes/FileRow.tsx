import type { ComponentChildren, ComponentProps, VNode } from "preact";
import { classNames } from "../../../components/ui/class-names";

interface FileRowProps extends Omit<ComponentProps<"button">, "type" | "class" | "className"> {
	/** The one shown under the list. */
	selected?: boolean;
	/** Icon buttons of size `sm` at the end of the row. */
	actions?: ComponentChildren;
	/** Shows `actions` only on the row in use, where there is a pointer: for a menu that a right click opens too. */
	quiet?: boolean;
}

/** One line of the file lists of the panes. Denser than a `ListRow`: a tree or a commit holds hundreds. */
export function FileRow({ selected, actions, quiet, children, ...rest }: FileRowProps): VNode {
	return (
		<div className={classNames("side-row", selected && "is-selected")}>
			<button {...rest} type="button" className="side-file">
				{children}
			</button>
			{actions ? <div className={classNames("side-row__actions", quiet && "is-quiet")}>{actions}</div> : null}
		</div>
	);
}
