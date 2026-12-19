import type { ComponentChildren, VNode } from "preact";
import { ExternalLink } from "./ui/ExternalLink";

type TagRenderer = (children: ComponentChildren, key: number) => VNode;

interface RichTextProps {
	/** Translated text with inline tags such as `<code>x</code>` or `<link>docs</link>`. */
	text: string;
	/** Renderers for custom tags; `code`, `strong`, `em` and `kbd` have defaults. */
	tags?: Record<string, TagRenderer>;
	/** Address of the `<link>` of the text. */
	href?: string;
}

const DEFAULT_TAGS: Record<string, TagRenderer> = {
	code: (children, key) => (
		<code key={key} className="font-code">
			{children}
		</code>
	),
	strong: (children, key) => <strong key={key}>{children}</strong>,
	em: (children, key) => <em key={key}>{children}</em>,
	kbd: (children, key) => (
		<kbd key={key} className="font-code">
			{children}
		</kbd>
	),
};

const TAG_PATTERN = /<([a-z][a-z0-9]*)>([\s\S]*?)<\/\1>/g;

/**
 * Render a translated sentence whose inline markup stays inside the string, so
 * translators can move it; nothing is parsed as HTML.
 */
export function RichText({ text, tags = {}, href }: RichTextProps): VNode {
	const link: TagRenderer = (children, key) =>
		href ? (
			<ExternalLink key={key} href={href}>
				{children}
			</ExternalLink>
		) : (
			<span key={key}>{children}</span>
		);
	const renderers: Record<string, TagRenderer> = { ...DEFAULT_TAGS, link, ...tags };
	const parts: ComponentChildren[] = [];
	let last = 0;
	let index = 0;
	for (const match of text.matchAll(TAG_PATTERN)) {
		const [whole, name, inner] = match;
		const start = match.index ?? 0;
		if (start > last) parts.push(text.slice(last, start));
		const render = renderers[name];
		parts.push(render ? render(inner, index++) : whole);
		last = start + whole.length;
	}
	if (last < text.length) parts.push(text.slice(last));
	return <>{parts}</>;
}
