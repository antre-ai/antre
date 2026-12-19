// ── Pending learned changes: list, detail pane, approve/reject/edit ─

import type { VNode } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { useFocusAfterRemoval } from "../../../components/keep-focus";
import { RowFailure } from "../../../components/RowFailure";
import { RowMenu } from "../../../components/RowMenu";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { useUniqueId } from "../../../components/ui/hooks";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { contextMenuTrigger, type MenuSpec } from "../../../components/ui/Menu";
import { FormMessage, Notice } from "../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../components/ui/States";
import { TextAreaField } from "../../../components/ui/Textarea";
import { formatDateTime } from "../../../format";
import { useTranslation } from "../../../i18n";
import { useFailures } from "../../../outcomes";
import {
	addedText,
	changedLines,
	type LearningOrigin,
	learningApi,
	learningRevision,
	type PendingView,
	reasonText,
	refreshLearningStatus,
	targetLabel,
} from "../../../stores/learning-store";
import { showToast } from "../../../ui";
import { LearningFailure } from "./LearningFailure";
import { DiffView, LearningPane } from "./LearningPane";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

function originLabel(origin: LearningOrigin, t: Translate): string {
	if (origin.kind === "review") return t("origin.review", { session: origin.session_key });
	return t(`origin.${origin.kind}`);
}

/** What the pane of a change asks for. */
type Mode = "read" | "edit" | "reject";

interface Pane {
	id: string;
	mode: Mode;
}

/** A change that does not fit its file has no diff: what it asks for is then all there is to show. */
function ChangeDiff({ view }: { view: PendingView }): VNode {
	const { t } = useTranslation("learning");
	const wanted = view.problem && !view.diff.trim() ? changedLines(view.proposal.change) : "";
	if (!wanted) return <DiffView diff={view.diff} label={t("diff.label")} />;
	return (
		<div className="flex flex-col gap-2">
			<p className="text-small text-ink-muted">{t("review.wanted")}</p>
			<DiffView diff={wanted} label={t("review.wanted")} />
		</div>
	);
}

interface DetailProps {
	view: PendingView;
	busy: boolean;
	failure?: string;
	/** The text was just changed. */
	saved: boolean;
	mode: Mode;
	onMode: (mode: Mode) => void;
	onApprove: () => void;
	onReject: (note: string) => void;
	onSave: (text: string) => void;
	onClose: () => void;
}

function PendingDetail({
	view,
	busy,
	failure,
	saved,
	mode,
	onMode,
	onApprove,
	onReject,
	onSave,
	onClose,
}: DetailProps): VNode {
	const { t } = useTranslation("learning");
	const { proposal } = view;
	const editable = addedText(proposal.change);
	// Null until something is typed, so that an answer that arrives late never replaces typed text.
	const [typed, setTyped] = useState<string | null>(null);
	const draft = typed ?? editable ?? "";
	const [note, setNote] = useState("");
	const fieldId = useUniqueId();
	useEffect(() => {
		// The button that was used is gone from the footer by now, and the focus with it.
		if (mode !== "read") document.getElementById(fieldId)?.focus();
		if (mode !== "edit") setTyped(null);
	}, [mode]);
	const blocked = view.problem ? t("review.problem") : undefined;

	const footer =
		mode === "edit" ? (
			<>
				<Button onClick={() => onMode("read")}>{t("common:actions.cancel")}</Button>
				<Button variant="primary" busy={busy} disabled={!draft.trim()} onClick={() => onSave(draft)}>
					{t("actions.saveEdit")}
				</Button>
			</>
		) : mode === "reject" ? (
			<>
				<Button onClick={() => onMode("read")}>{t("common:actions.cancel")}</Button>
				<Button variant="danger" busy={busy} onClick={() => onReject(note)}>
					{t("actions.confirmReject")}
				</Button>
			</>
		) : (
			<>
				<Button disabled={busy} onClick={() => onMode("reject")}>
					{t("actions.reject")}
				</Button>
				{editable === null ? null : (
					<Button disabled={busy} onClick={() => onMode("edit")}>
						{t("actions.edit")}
					</Button>
				)}
				<Button variant="primary" busy={busy} disabledReason={blocked} onClick={onApprove}>
					{t("actions.approve")}
				</Button>
			</>
		);

	return (
		<LearningPane title={targetLabel(proposal.target)} onClose={onClose} footer={footer}>
			<p className="text-body text-ink">{proposal.reason}</p>
			<p className="text-small text-ink-muted">
				{t(`verb.${proposal.change.op}`)} · {originLabel(proposal.origin, t)} · {formatDateTime(proposal.created_at)}
			</p>
			{view.stale ? <Notice tone="warn">{t("review.stale")}</Notice> : null}
			{view.problem ? (
				<Notice tone="error" title={t("review.problem")}>
					{reasonText(view.conflict, view.problem)}
				</Notice>
			) : null}
			{mode === "edit" ? (
				<TextAreaField
					id={fieldId}
					label={t("review.editLabel")}
					mono
					rows={12}
					value={draft}
					onInput={setTyped}
					error={failure}
				/>
			) : (
				<ChangeDiff view={view} />
			)}
			{mode === "reject" ? (
				<TextField
					id={fieldId}
					label={t("review.rejectNote")}
					value={note}
					onInput={setNote}
					placeholder={t("review.rejectNotePlaceholder")}
				/>
			) : null}
			{mode === "edit" ? null : <FormMessage error={failure} success={saved ? t("review.saved") : undefined} />}
		</LearningPane>
	);
}

export function ReviewTab(): VNode {
	const { t } = useTranslation("learning");
	const [items, setItems] = useState<PendingView[] | null>(null);
	const [error, setError] = useState("");
	const [pane, setPane] = useState<Pane | null>(null);
	/** The changes being answered: another one can be read meanwhile. */
	const [busy, setBusy] = useState<string[]>([]);
	const [savedId, setSavedId] = useState<string | null>(null);
	const failures = useFailures();
	const revision = learningRevision.value;

	const load = useCallback(() => {
		learningApi
			.pending()
			.then((pending) => {
				setItems(pending);
				setError("");
			})
			.catch((err: Error) => setError(err.message));
	}, []);

	useEffect(load, [load, revision]);

	const selected = items?.find((item) => item.proposal.id === pane?.id) ?? null;

	const run = async ({ proposal }: PendingView, action: () => Promise<unknown>): Promise<boolean> => {
		const { id } = proposal;
		setBusy((ids) => [...ids, id]);
		setSavedId(null);
		failures.set(id, null);
		try {
			await action();
			load();
			void refreshLearningStatus();
			return true;
		} catch (err) {
			const { message } = err as Error;
			failures.set(id, message, t("errors.about", { target: targetLabel(proposal.target), error: message }));
			return false;
		} finally {
			setBusy((ids) => ids.filter((other) => other !== id));
		}
	};

	const show = (id: string, mode: Mode) => {
		setPane({ id, mode });
		setSavedId(null);
		failures.set(id, null);
	};
	/** For an answer that arrives late: another change can be open by then. */
	const replacePane = (id: string, next: Pane | null) => setPane((open) => (open?.id === id ? next : open));

	const list = useFocusAfterRemoval(items?.length ?? 0);
	const settle = async (view: PendingView, action: () => Promise<unknown>, success: string) => {
		if (!(await run(view, action))) return;
		showToast(success, "success");
		replacePane(view.proposal.id, null);
	};
	const approve = (view: PendingView) =>
		settle(view, () => learningApi.approve(view.proposal.id), t("review.approved"));
	const reject = (view: PendingView, note: string) =>
		settle(view, () => learningApi.reject(view.proposal.id, note.trim() || undefined), t("review.rejected"));
	const save = async (view: PendingView, text: string) => {
		const { id } = view.proposal;
		if (!(await run(view, () => learningApi.revise(id, text)))) return;
		replacePane(id, { id, mode: "read" });
		setSavedId(id);
	};

	const menuFor = (view: PendingView): MenuSpec => ({
		label: t("review.menuLabel", { target: targetLabel(view.proposal.target) }),
		items: [
			{
				id: "approve",
				label: t("actions.approve"),
				icon: "check",
				disabled: !!view.problem,
				description: view.problem ? t("review.problem") : undefined,
				onSelect: () => void approve(view),
			},
			...(addedText(view.proposal.change) === null
				? []
				: [
						{
							id: "edit",
							label: t("actions.edit"),
							icon: "edit",
							onSelect: () => show(view.proposal.id, "edit"),
						},
					]),
			{
				id: "reject",
				label: t("actions.reject"),
				icon: "x",
				danger: true,
				separatorBefore: true,
				onSelect: () => show(view.proposal.id, "reject"),
			},
		],
	});

	if (error && !items) return <LearningFailure message={error} onRetry={load} />;
	if (!items) return <Loading block />;

	return (
		<div className="learning-split">
			<div ref={list} tabIndex={-1} className="learning-split-main outline-none">
				{error ? <LearningFailure message={error} onRetry={load} /> : null}
				{items.length === 0 ? (
					<EmptyState icon="check-circle" title={t("review.empty")}>
						{t("review.emptyText")}
					</EmptyState>
				) : (
					<List label={t("review.listLabel")}>
						{items.map((view) => {
							const { proposal } = view;
							const isOpen = proposal.id === pane?.id;
							const isBusy = busy.includes(proposal.id);
							const failure = failures.of(proposal.id);
							return (
								<ListRow
									key={proposal.id}
									title={targetLabel(proposal.target)}
									badges={
										<>
											<Badge>{t(`verb.${proposal.change.op}`)}</Badge>
											{view.stale ? <Badge tone="warn">{t("review.staleBadge")}</Badge> : null}
											{view.problem ? <Badge tone="error">{t("review.problemBadge")}</Badge> : null}
										</>
									}
									meta={
										<>
											<div>{proposal.reason}</div>
											<div>
												{originLabel(proposal.origin, t)} · {formatDateTime(proposal.created_at)}
											</div>
										</>
									}
									error={failure && !isOpen ? <RowFailure lines={[failure]} /> : null}
									selected={isOpen}
									onSelect={() => {
										// Again on the open one: what is typed in it stays.
										if (isOpen) return;
										setPane({ id: proposal.id, mode: "read" });
										setSavedId(null);
									}}
									actions={
										<RowMenu
											label={t("review.menuLabel", { target: targetLabel(proposal.target) })}
											getMenu={() => menuFor(view)}
											busy={isBusy}
										/>
									}
									{...contextMenuTrigger(() => (isBusy ? null : menuFor(view)))}
								/>
							);
						})}
					</List>
				)}
			</div>
			{selected && pane ? (
				<PendingDetail
					key={selected.proposal.id}
					view={selected}
					busy={busy.includes(pane.id)}
					failure={failures.of(pane.id)}
					saved={savedId === pane.id}
					mode={pane.mode}
					onMode={(next) => show(selected.proposal.id, next)}
					onApprove={() => void approve(selected)}
					onReject={(note) => void reject(selected, note)}
					onSave={(text) => void save(selected, text)}
					onClose={() => setPane(null)}
				/>
			) : null}
		</div>
	);
}
