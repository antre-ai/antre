import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { Notice } from "../../../../components/ui/Notice";
import { useTranslation } from "../../../../i18n";
import { withReason } from "../../../../refusal";
import { showToast } from "../../../../ui";
import { type Draft, draftText } from "./api";

interface AgentDraftOptions {
	sessionKey: string;
	kind: "commit" | "pullRequest";
	/** What the fields hold. */
	written: string;
	/** Fills the fields. */
	onUse: (draft: Draft) => void;
}

interface AgentDraft {
	busy: boolean;
	ask: () => Promise<void>;
	/** Offers the draft when the fields were changed while the agent wrote it. */
	offer: VNode | null;
	/** Takes the offer away: the fields were sent. */
	withdraw: () => void;
}

/** The agent may take two minutes to draft a text, and the fields stay open meanwhile. */
export function useAgentDraft({ sessionKey, kind, written, onUse }: AgentDraftOptions): AgentDraft {
	const { t } = useTranslation("git");
	const [busy, setBusy] = useState(false);
	const [offered, setOffered] = useState<Draft | null>(null);
	const current = useRef(written);
	current.current = written;

	const ask = async () => {
		const before = current.current;
		setBusy(true);
		setOffered(null);
		try {
			const draft = await draftText(sessionKey, kind);
			if (current.current === before) onUse(draft);
			else setOffered(draft);
		} catch (cause) {
			showToast(withReason(t("draftFailed"), cause), "error");
		} finally {
			setBusy(false);
		}
	};

	const close = (button: HTMLElement) => {
		button.closest("form")?.querySelector<HTMLElement>("input, textarea")?.focus();
		setOffered(null);
	};

	const offer = offered ? (
		<Notice
			live="alert"
			compact
			actions={
				<>
					<Button size="sm" variant="ghost" onClick={(event) => close(event.currentTarget)}>
						{t("keepMine")}
					</Button>
					<Button
						size="sm"
						onClick={(event) => {
							onUse(offered);
							close(event.currentTarget);
						}}
					>
						{t("useDraft")}
					</Button>
				</>
			}
		>
			{t("draftReady", { title: offered.title })}
		</Notice>
	) : null;

	return { busy, ask, offer, withdraw: () => setOffered(null) };
}
