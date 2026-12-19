import type { ComponentChildren, VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { Notice } from "../../components/ui/Notice";
import { t } from "../../i18n";

interface SecretShownOnceProps {
	title: ComponentChildren;
	/** Why it has to be kept. */
	text?: ComponentChildren;
	/** Names the secret, for screen readers and on its copy button. */
	label: string;
	secret: string;
	/** Takes the place of the button that closes the notice. */
	actions?: ComponentChildren;
	onClose?: () => void;
	"data-testid"?: string;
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
			{t("settings:security.secretSaved")}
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
