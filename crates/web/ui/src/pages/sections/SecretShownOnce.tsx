import type { ComponentChildren, VNode } from "preact";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { Notice } from "../../components/ui/Notice";

interface SecretShownOnceProps {
	title: ComponentChildren;
	/** Why it has to be kept. */
	text?: ComponentChildren;
	/** Names the secret, for screen readers and on its copy button. */
	label: string;
	secret: string;
	actions?: ComponentChildren;
	"data-testid"?: string;
}

/** A new key or a recovery key. It wraps instead of being cut: some people write it down. */
export function SecretShownOnce({ title, text, label, secret, actions, ...rest }: SecretShownOnceProps): VNode {
	return (
		<Notice {...rest} tone="warn" title={title} actions={actions}>
			<div className="flex flex-col gap-2">
				{text ? <p>{text}</p> : null}
				<CodeBlock label={label} text={secret} wrap />
			</div>
		</Notice>
	);
}
