import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { Avatar } from "../../components/ui/List";

interface PictureProps {
	src: string;
	/** Its first letter takes the place of a picture that does not load. */
	name: string;
	/** `sm` on a line of text. */
	size?: "sm" | "md";
}

/** The picture of a person or an organization, which comes from another site and may not arrive. */
export function Picture({ src, name, size = "md" }: PictureProps): VNode {
	const missing = useSignal(false);
	if (missing.value) return <Avatar size={size}>{name.charAt(0).toUpperCase()}</Avatar>;
	return (
		<img
			src={src}
			alt=""
			className={size === "sm" ? "size-5 rounded-corner-xs" : "size-8 rounded-corner-m"}
			onError={() => {
				missing.value = true;
			}}
		/>
	);
}
