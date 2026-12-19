import type { ComponentChildren } from "preact";

/** The text of children that are only text, such as `Delete {name}`; none when there is markup in them. */
export function plainText(children: ComponentChildren): string | undefined {
	if (typeof children === "string" || typeof children === "number") return String(children);
	if (!(Array.isArray(children) && children.length > 0)) return undefined;
	const parts = children.filter((child) => child !== null && child !== undefined && typeof child !== "boolean");
	const texts = parts.map(plainText);
	return texts.length > 0 && texts.every((text) => text !== undefined) ? texts.join("") : undefined;
}
