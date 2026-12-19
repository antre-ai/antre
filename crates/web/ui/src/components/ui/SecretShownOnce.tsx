import type { ComponentChildren, VNode } from "preact";
import { t } from "../../i18n";
import { Button } from "./Button";
import { CodeBlock } from "./CodeBlock";
import { Notice } from "./Notice";
import type { RootProps } from "./root-props";

interface SecretShownOnceProps extends Omit<RootProps, "title"> {
	title: ComponentChildren;
	/** Why it has to be kept. */
	text?: ComponentChildren;
	/** Names the secret, for screen readers and on its copy button. */
	label: string;
	secret: string;
	/** Takes the place of the button that closes the notice. */
	actions?: ComponentChildren;
	onClose?: () => void;
}

/** A new key or a recovery key. It wraps instead of being cut: some people write it down. */
export function SecretShownOnce({
	title,
	text,
	label,
	secret,
	actions,
	onClose,
	...rest
}: SecretShownOnceProps): VNode {
	const close = onClose ? (
		<Button size="sm" onClick={onClose}>
			{t("common:labels.secretSaved")}
		</Button>
	) : undefined;
	return (
		<Notice {...rest} tone="warn" title={title} actions={actions ?? close}>
			<div className="flex flex-col gap-2">
				{text ? <p>{text}</p> : null}
				<CodeBlock label={label} text={secret} wrap />
			</div>
		</Notice>
	);
}
