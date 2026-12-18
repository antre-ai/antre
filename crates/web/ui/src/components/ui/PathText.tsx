import type { VNode } from "preact";
import { classNames } from "./class-names";
import type { RootProps } from "./root-props";
import { tipAttributes } from "./Tooltip";

interface PathTextProps extends RootProps<"span"> {
	/** A file path or an address. */
	path: string;
	className?: string;
}

/** A path on one line that gives up its beginning first: the end says which file it is. */
export function PathText({ path, className, ...rest }: PathTextProps): VNode {
	return (
		<span {...tipAttributes(path, path)} {...rest} className={classNames("an-path", className)}>
			{path}
		</span>
	);
}
