import type { PartialInputHTMLAttributes, VNode } from "preact";

export type PlainInputType = "text" | "password" | "number" | "email" | "url" | "search" | "tel";

interface PlainInputProps extends Omit<PartialInputHTMLAttributes<HTMLInputElement>, "type" | "role"> {
	type: PlainInputType;
}

/** Preact types `<input>` as one union member per `type` literal, so a run-time type needs one branch per value. */
export function PlainInput({ type, ...rest }: PlainInputProps): VNode {
	switch (type) {
		case "password":
			return <input type="password" {...rest} />;
		case "number":
			return <input type="number" {...rest} />;
		case "email":
			return <input type="email" {...rest} />;
		case "url":
			return <input type="url" {...rest} />;
		case "search":
			return <input type="search" {...rest} />;
		case "tel":
			return <input type="tel" {...rest} />;
		default:
			return <input type="text" {...rest} />;
	}
}
