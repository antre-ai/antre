// What an update to the database left behind: keys not imported yet, files with keys in plain text.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { confirmAction } from "../../confirm";
import { t } from "../../i18n";
import { deleteKeyBackups, keyFiles } from "./accounts";
import { UnlockVaultLink } from "./UnlockVaultLink";

/** Keys of an earlier version that are not in the database yet, so their accounts are missing. */
export function PendingKeyImport(): VNode | null {
	const pending = keyFiles.value.pendingImport;
	if (!pending) return null;
	if (pending.reason === "failed") {
		return (
			<Notice tone="warn" title={t("providers:pendingImport.failedTitle")} data-testid="pending-key-import">
				<p>{t("providers:pendingImport.failedHint")}</p>
				<p className="wrap-anywhere">{pending.detail}</p>
			</Notice>
		);
	}
	return (
		<Notice
			tone="warn"
			title={t("providers:pendingImport.lockedTitle")}
			actions={<UnlockVaultLink />}
			data-testid="pending-key-import"
		>
			{t("providers:pendingImport.lockedHint")}
		</Notice>
	);
}

export function KeyBackups(): VNode | null {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const { paths } = keyFiles.value;
	if (paths.length === 0) return null;

	async function onDelete(): Promise<void> {
		const yes = await confirmAction({
			title: t("providers:backups.confirm"),
			text: t("providers:backups.confirmText"),
			confirmLabel: t("providers:backups.delete"),
			tone: "danger",
		});
		if (!yes) return;
		setBusy(true);
		setError(await deleteKeyBackups());
		setBusy(false);
	}

	return (
		<Notice
			tone="warn"
			title={t("providers:backups.title")}
			actions={
				<>
					<Button size="sm" icon="trash" busy={busy} onClick={() => void onDelete()}>
						{t("providers:backups.delete")}
					</Button>
					<FormMessage error={error} />
				</>
			}
			data-testid="key-backups"
		>
			<p>{t("providers:backups.hint")}</p>
			<ul>
				{paths.map((path) => (
					<li key={path} className="font-code wrap-anywhere">
						{path}
					</li>
				))}
			</ul>
		</Notice>
	);
}
