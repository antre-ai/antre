import type { ComponentProps, VNode } from "preact";
import { classNames } from "../../../components/ui/class-names";

interface FileRowProps extends Omit<ComponentProps<"button">, "type" | "class" | "className"> {
	/** The one shown under the list. */
	selected?: boolean;
}

/** One line of the file lists of the panes. Denser than a `ListRow`: a tree or a commit holds hundreds. */
export function FileRow({ selected, children, ...rest }: FileRowProps): VNode {
	return (
		<button {...rest} type="button" className={classNames("side-file", selected && "is-selected")}>
			{children}
		</button>
	);
}
