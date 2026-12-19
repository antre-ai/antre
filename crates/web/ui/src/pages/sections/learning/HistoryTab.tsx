// ── Append-only ledger with single-change rollback ────────────

import type { VNode } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { useFocusInRow } from "../../../components/keep-focus";
import { RowFailure } from "../../../components/RowFailure";
import { RowMenu } from "../../../components/RowMenu";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { List, ListRow } from "../../../components/ui/List";
import { contextMenuTrigger, type MenuSpec } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../components/ui/States";
import { confirmAction } from "../../../confirm";
import { formatDateTime } from "../../../format";
import { useTranslation } from "../../../i18n";
import { useFailures } from "../../../outcomes";
import { type LedgerView, learningApi, learningRevision, targetLabel } from "../../../stores/learning-store";
import { showToast } from "../../../ui";
import { LearningFailure } from "./LearningFailure";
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
	const [diffError, setDiffError] = useState("");
	const [busy, setBusy] = useState<string[]>([]);
	const failures = useFailures();
	const main = useFocusInRow();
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
		setDiffError("");
		if (!selectedId) return;
		let current = true;
		learningApi.ledgerDiff(selectedId).then(
			(text) => {
				if (current) setDiff(text);
			},
			(err: Error) => {
				if (current) setDiffError(err.message);
			},
		);
		return () => {
			current = false;
		};
	}, [selectedId]);

	const selected = items?.find((view) => view.entry.id === selectedId) ?? null;

	const rollback = async ({ entry }: LedgerView) => {
		const { id } = entry;
		const target = targetLabel(entry.target);
		const yes = await confirmAction({
			title: t("history.confirmRollback", { target }),
			text: t("history.confirmRollbackText"),
			confirmLabel: t("history.rollback"),
			tone: "danger",
		});
		if (!yes) return;
		setBusy((ids) => [...ids, id]);
		failures.set(id, null);
		try {
			await learningApi.rollback(id, t("history.rollbackReason"));
			showToast(t("history.rolledBack"), "success");
			load();
		} catch (err) {
			const { message } = err as Error;
			failures.set(id, message, t("errors.about", { target, error: message }));
		} finally {
			setBusy((ids) => ids.filter((other) => other !== id));
		}
	};

	const menuFor = (view: LedgerView): MenuSpec => ({
		label: t("history.menuLabel", { target: targetLabel(view.entry.target) }),
		items: [
			{
				id: "diff",
				label: t("history.viewDiff"),
				icon: "file",
				onSelect: () => setSelectedId(view.entry.id),
			},
			{
				id: "rollback",
				label: t("history.rollback"),
				icon: "rewind",
				danger: true,
				disabled: !canRollBack(view),
				description: canRollBack(view) ? undefined : t("history.cannotRollback"),
				separatorBefore: true,
				onSelect: () => void rollback(view),
			},
		],
	});

	if (error && !items) return <LearningFailure message={error} onRetry={load} />;
	if (!items) return <Loading block />;

	return (
		<div className="learning-split">
			<div ref={main} className="learning-split-main">
				{error ? <LearningFailure message={error} onRetry={load} /> : null}
				{skill ? (
					<p className="text-small text-ink-muted">
						{t("history.filteredBy", { skill })}{" "}
						<Button variant="link" onClick={onClearSkill}>
							{t("history.showAll")}
						</Button>
					</p>
				) : null}
				{items.length === 0 ? (
					<EmptyState icon="clock" title={t("history.empty")} />
				) : (
					<List label={t("history.listLabel")}>
						{items.map((view) => {
							const { entry } = view;
							const target = targetLabel(entry.target);
							const isBusy = busy.includes(entry.id);
							const failure = failures.of(entry.id);
							return (
								<ListRow
									key={entry.id}
									title={view.reverted_by ? <span className="line-through text-ink-muted">{target}</span> : target}
									badges={
										<>
											<Badge>{t(`verb.${entry.action}`)}</Badge>
											{view.reverted_by ? <Badge tone="warn">{t("history.revertedBadge")}</Badge> : null}
										</>
									}
									meta={
										<>
											<div>{entry.reason}</div>
											<div>
												{t(`actor.${entry.actor}`)}
												{entry.approved && entry.actor !== "user" ? ` · ${t("history.approved")}` : ""} ·{" "}
												{formatDateTime(entry.at)}
											</div>
										</>
									}
									error={failure && entry.id !== selectedId ? <RowFailure lines={[failure]} /> : null}
									selected={entry.id === selectedId}
									onSelect={() => setSelectedId(entry.id)}
									actions={
										<RowMenu label={t("history.menuLabel", { target })} getMenu={() => menuFor(view)} busy={isBusy} />
									}
									{...contextMenuTrigger(() => (isBusy ? null : menuFor(view)))}
								/>
							);
						})}
					</List>
				)}
			</div>
			{selected ? (
				<LearningPane
					title={targetLabel(selected.entry.target)}
					onClose={() => setSelectedId(null)}
					footer={
						canRollBack(selected) ? (
							<Button variant="danger" busy={busy.includes(selected.entry.id)} onClick={() => void rollback(selected)}>
								{t("history.rollback")}
							</Button>
						) : null
					}
				>
					<p className="text-body text-ink">{selected.entry.reason}</p>
					<p className="text-small text-ink-muted">
						{t(`verb.${selected.entry.action}`)} · {t(`actor.${selected.entry.actor}`)} ·{" "}
						{formatDateTime(selected.entry.at)}
					</p>
					{selected.reverted_by ? <Notice tone="warn">{t("history.revertedNote")}</Notice> : null}
					{failures.of(selected.entry.id) ? <Notice tone="error">{failures.of(selected.entry.id)}</Notice> : null}
					{diffError ? <Notice tone="error">{diffError}</Notice> : null}
					{diff === null ? null : <DiffView diff={diff} label={t("diff.label")} />}
					{diff === null && !diffError ? <Loading /> : null}
				</LearningPane>
			) : null}
		</div>
	);
}
