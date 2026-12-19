// ── Confirmation before an MCP App view opens a link ────────

import { Button } from "../../../components/ui/Button";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { Dialog } from "../../../components/ui/Dialog";
import { useTranslation } from "../../../i18n";

export interface LinkPrompt {
	url: string;
	resolve: (open: boolean) => void;
}

interface AppLinkDialogProps {
	prompt: LinkPrompt | null;
	server: string;
	onDone: () => void;
}

export function AppLinkDialog({ prompt, server, onDone }: AppLinkDialogProps) {
	const { t } = useTranslation("canvas");
	if (!prompt) return null;
	const answer = (open: boolean) => {
		prompt.resolve(open);
		onDone();
	};
	return (
		<Dialog
			open
			onClose={() => answer(false)}
			title={t("appOpenLinkTitle")}
			footer={
				<>
					<Button onClick={() => answer(false)}>{t("common:actions.cancel")}</Button>
					<Button variant="primary" onClick={() => answer(true)}>
						{t("appOpenLinkConfirm")}
					</Button>
				</>
			}
		>
			<p>{t("appOpenLink", { server })}</p>
			<CodeBlock label={t("appLink")} text={prompt.url} wrap copy={false} data-testid="app-link-url" />
		</Dialog>
	);
}
