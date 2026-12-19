import type { VNode } from "preact";
import { CopyButton } from "../components/ui/CopyButton";
import { t } from "../i18n";

/** The code to type on the login page of a provider. */
export function LoginCode({ code }: { code: string }): VNode {
	return (
		<div className="flex items-center gap-2">
			<strong className="whitespace-nowrap font-code text-title text-ink-strong" data-testid="provider-login-code">
				{code}
			</strong>
			<CopyButton iconOnly text={code} label={t("providers:accounts.loginCodeCopy")} />
		</div>
	);
}
