// ── LLMs page: key files of an earlier version ─────────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { confirmAction } from "../../confirm";
import { t } from "../../i18n";
import { deleteKeyBackups, keyFiles } from "./accounts";
import { UnlockVaultLink } from "./UnlockVaultLink";

/** Keys of an earlier version that are not in the database yet, so their accounts are missing. */
export function PendingKeyImport(): VNode | null {
	const pending = keyFiles.value.pendingImport;
	if (!pending) return null;
	const locked = pending.reason === "vault_locked";
	return (
		<div className="an-list" data-testid="pending-key-import" role="status">
			<div className="an-item">
				<span className="an-i an-i-warn shrink-0 text-state-warn" aria-hidden="true" />
				<div className="grow basis-56 min-w-0">
					<div className="an-item__title">
						{t(locked ? "providers:pendingImport.lockedTitle" : "providers:pendingImport.failedTitle")}
					</div>
					{pending.reason === "failed" ? (
						<>
							<div className="an-item__sub">{t("providers:pendingImport.failedHint")}</div>
							<div className="an-item__sub wrap-anywhere">{pending.detail}</div>
						</>
					) : (
						<div className="an-item__sub">
							{t("providers:pendingImport.lockedHint")} <UnlockVaultLink />
						</div>
					)}
				</div>
			</div>
		</div>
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
			confirmLabel: t("common:actions.delete"),
			tone: "danger",
		});
		if (!yes) return;
		setBusy(true);
		setError(await deleteKeyBackups());
		setBusy(false);
	}

	return (
		<div className="an-list" data-testid="key-backups">
			<div className="an-item">
				<span className="an-i an-i-warn shrink-0 text-state-warn" aria-hidden="true" />
				<div className="grow basis-56 min-w-0">
					<div className="an-item__title">{t("providers:backups.title")}</div>
					<div className="an-item__sub">{t("providers:backups.hint")}</div>
					{paths.map((path) => (
						<div key={path} className="an-item__sub an-mono wrap-anywhere">
							{path}
						</div>
					))}
					{error ? (
						<div className="an-item__sub text-state-error" role="alert">
							{error}
						</div>
					) : null}
				</div>
				<button type="button" className="an-btn an-btn--sm" disabled={busy} onClick={() => void onDelete()}>
					<span className="an-i an-i-trash an-i--sm" aria-hidden="true" />
					{t("providers:backups.delete")}
				</button>
			</div>
		</div>
	);
}
