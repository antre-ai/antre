// ── Append-only ledger with single-change rollback ────────────

import type { VNode } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Badge, EmptyState, Loading } from "../../../components/forms";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../../components/ui/Menu";
import { confirmAction } from "../../../confirm";
import { formatDateTime } from "../../../format";
import { useTranslation } from "../../../i18n";
import { type LedgerView, learningApi, learningRevision, targetLabel } from "../../../stores/learning-store";
import { showToast } from "../../../ui";
import { DiffView, LearningPane } from "./LearningPane";

interface HistoryTabProps {
	/** Only entries for this skill; cleared with `onClearSkill`. */
	skill: string | null;
	onClearSkill: () => void;
}

function canRollBack(view: LedgerView): boolean {
	return view.entry.action !== "rollback" && !view.reverted_by;
}

export function HistoryTab({ skill, onClearSkill }: HistoryTabProps): VNode {
	const { t } = useTranslation("learning");
	const [items, setItems] = useState<LedgerView[] | null>(null);
	const [error, setError] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [diff, setDiff] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const revision = learningRevision.value;

	const load = useCallback(() => {
		learningApi
			.ledger(skill ?? undefined)
			.then((entries) => {
				setItems(entries);
				setError("");
			})
			.catch((err: Error) => setError(err.message));
	}, [skill]);

	useEffect(load, [load, revision]);

	useEffect(() => {
		setDiff(null);
		if (!selectedId) return;
		learningApi
			.ledgerDiff(selectedId)
			.then(setDiff)
			.catch((err: Error) => setDiff(`! ${err.message}`));
	}, [selectedId]);

	const selected = items?.find((view) => view.entry.id === selectedId) ?? null;

	const rollback = async (view: LedgerView) => {
		const yes = await confirmAction({
			title: t("history.confirmRollback", { target: targetLabel(view.entry.target) }),
			text: t("history.confirmRollbackText"),
			confirmLabel: t("history.rollback"),
			tone: "danger",
		});
		if (!yes) return;
		setBusy(true);
		try {
			await learningApi.rollback(view.entry.id, t("history.rollbackReason"));
			showToast(t("history.rolledBack"), "success");
			load();
		} catch (err) {
			showToast((err as Error).message, "error");
		} finally {
			setBusy(false);
		}
	};

	const menuFor = (view: LedgerView): MenuSpec => ({
		label: t("history.menuLabel", { target: targetLabel(view.entry.target) }),
		items: [
			{
				id: "diff",
				label: t("history.viewDiff"),
				icon: "icon-document",
				onSelect: () => setSelectedId(view.entry.id),
			},
			{
				id: "rollback",
				label: t("history.rollback"),
				icon: "icon-retry",
				danger: true,
				disabled: !canRollBack(view),
				title: canRollBack(view) ? undefined : t("history.cannotRollback"),
				separatorBefore: true,
				onSelect: () => void rollback(view),
			},
		],
	});

	if (error) return <p className="learning-notice learning-notice-error">{error}</p>;
	if (!items) return <Loading message={t("loading")} />;

	return (
		<div className={`learning-split ${selected ? "has-pane" : ""}`}>
			<div className="learning-list-col">
				{skill ? (
					<p className="learning-filter">
						{t("history.filteredBy", { skill })}
						<button type="button" className="learning-link" onClick={onClearSkill}>
							{t("history.showAll")}
						</button>
					</p>
				) : null}
				{items.length === 0 ? (
					<EmptyState message={t("history.empty")} />
				) : (
					<ul className="learning-list" aria-label={t("history.listLabel")}>
						{items.map((view) => {
							const { entry } = view;
							const active = entry.id === selectedId;
							return (
								<li
									key={entry.id}
									className={`learning-row ${active ? "active" : ""} ${view.reverted_by ? "reverted" : ""}`}
									{...contextMenuTrigger(() => menuFor(view))}
								>
									<button
										type="button"
										className="learning-row-main"
										aria-current={active ? "true" : undefined}
										onClick={() => setSelectedId(entry.id)}
									>
										<span className="learning-row-title">
											<span className="truncate">{targetLabel(entry.target)}</span>
											<Badge label={t(`verb.${entry.action}`)} />
											{view.reverted_by ? <Badge label={t("history.revertedBadge")} variant="warning" /> : null}
										</span>
										<span className="learning-row-meta">{entry.reason}</span>
										<span className="learning-row-meta">
											{t(`actor.${entry.actor}`)}
											{entry.approved && entry.actor !== "user" ? ` · ${t("history.approved")}` : ""} ·{" "}
											{formatDateTime(entry.at)}
										</span>
									</button>
									<MenuButton
										label={t("history.menuLabel", { target: targetLabel(entry.target) })}
										getMenu={() => menuFor(view)}
									/>
								</li>
							);
						})}
					</ul>
				)}
			</div>
			{selected ? (
				<LearningPane
					title={targetLabel(selected.entry.target)}
					onClose={() => setSelectedId(null)}
					footer={
						canRollBack(selected) ? (
							<button
								type="button"
								className="provider-btn provider-btn-danger"
								disabled={busy}
								onClick={() => void rollback(selected)}
							>
								{t("history.rollback")}
							</button>
						) : null
					}
				>
					<p className="text-body text-ink">{selected.entry.reason}</p>
					<p className="text-small text-ink-muted">
						{t(`verb.${selected.entry.action}`)} · {t(`actor.${selected.entry.actor}`)} ·{" "}
						{formatDateTime(selected.entry.at)}
					</p>
					{selected.reverted_by ? (
						<p className="learning-notice learning-notice-warn" role="note">
							{t("history.revertedNote")}
						</p>
					) : null}
					{diff === null ? <Loading message={t("loading")} /> : <DiffView diff={diff} label={t("diff.label")} />}
				</LearningPane>
			) : null}
		</div>
	);
}
