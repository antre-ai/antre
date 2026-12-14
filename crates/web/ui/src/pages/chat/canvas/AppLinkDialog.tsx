// ── Confirmation before an MCP App view opens a link ────────

import { useTranslation } from "../../../i18n";
import { Modal } from "../../../ui";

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
		<Modal show={true} onClose={() => answer(false)} title={t("appOpenLinkTitle")}>
			<p className="text-sm text-[var(--text)] mb-2">{t("appOpenLink", { server })}</p>
			<p className="font-mono text-xs break-all text-[var(--text-strong)] mb-4" data-testid="app-link-url">
				{prompt.url}
			</p>
			<div className="flex gap-2 justify-end">
				<button type="button" className="provider-btn provider-btn-secondary" onClick={() => answer(false)}>
					{t("common:actions.cancel")}
				</button>
				<button type="button" className="provider-btn" onClick={() => answer(true)}>
					{t("appOpenLinkConfirm")}
				</button>
			</div>
		</Modal>
	);
}
