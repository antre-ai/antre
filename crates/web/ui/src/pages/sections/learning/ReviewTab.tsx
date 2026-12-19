// ── Pending learned changes: list, detail pane, approve/reject/edit ─

import type { VNode } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { RowFailure } from "../../../components/RowFailure";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { useUniqueId } from "../../../components/ui/hooks";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../../components/ui/Menu";
import { FormMessage, Notice } from "../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../components/ui/States";
import { TextAreaField } from "../../../components/ui/Textarea";
import { formatDateTime } from "../../../format";
import { useTranslation } from "../../../i18n";
import {
	addedText,
	type LearningOrigin,
	learningApi,
	learningRevision,
	type PendingView,
	reasonText,
	refreshLearningStatus,
	targetLabel,
} from "../../../stores/learning-store";
import { showToast } from "../../../ui";
import { useFocusAfterRemoval } from "../../skills/focus-after-removal";
import { LearningFailure } from "./LearningFailure";
import { DiffView, LearningPane } from "./LearningPane";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

function originLabel(origin: LearningOrigin, t: Translate): string {
	if (origin.kind === "review") return t("origin.review", { session: origin.session_key });
	return t(`origin.${origin.kind}`);
}

/** What came of the last action: the open pane says it, else the row. */
interface Outcome {
	id: string;
	error?: string;
	success?: string;
}

/** What the pane of a change asks for. */
type Mode = "read" | "edit" | "reject";

interface DetailProps {
	view: PendingView;
	busy: boolean;
	outcome: Outcome | null;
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
	outcome,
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
					error={outcome?.error}
				/>
			) : (
				<DiffView diff={view.diff} label={t("diff.label")} />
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
			{mode === "edit" ? null : <FormMessage error={outcome?.error} success={outcome?.success} />}
		</LearningPane>
	);
}

export function ReviewTab(): VNode {
	const { t } = useTranslation("learning");
	const [items, setItems] = useState<PendingView[] | null>(null);
	const [error, setError] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [mode, setMode] = useState<Mode>("read");
	const [busy, setBusy] = useState(false);
	const [outcome, setOutcome] = useState<Outcome | null>(null);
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

	const selected = items?.find((item) => item.proposal.id === selectedId) ?? null;

	const run = async (view: PendingView, action: () => Promise<unknown>): Promise<boolean> => {
		setBusy(true);
		setOutcome(null);
		try {
			await action();
			if (view.proposal.id === selectedId) setMode("read");
			load();
			void refreshLearningStatus();
			return true;
		} catch (err) {
			setOutcome({ id: view.proposal.id, error: (err as Error).message });
			return false;
		} finally {
			setBusy(false);
		}
	};

	const show = (id: string | null, next: Mode = "read") => {
		setSelectedId(id);
		setMode(next);
		setOutcome(null);
	};

	const list = useFocusAfterRemoval(items?.length ?? 0);
	const settle = async (view: PendingView, action: () => Promise<unknown>, success: string) => {
		if (!(await run(view, action))) return;
		showToast(success, "success");
		if (selectedId === view.proposal.id) setSelectedId(null);
	};
	const approve = (view: PendingView) =>
		settle(view, () => learningApi.approve(view.proposal.id), t("review.approved"));
	const reject = (view: PendingView, note: string) =>
		settle(view, () => learningApi.reject(view.proposal.id, note.trim() || undefined), t("review.rejected"));
	const save = async (view: PendingView, text: string) => {
		const ok = await run(view, () => learningApi.revise(view.proposal.id, text));
		if (ok) setOutcome({ id: view.proposal.id, success: t("review.saved") });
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
									error={
										outcome?.error && outcome.id === proposal.id && proposal.id !== selectedId ? (
											<RowFailure lines={[outcome.error]} />
										) : null
									}
									selected={proposal.id === selectedId}
									onSelect={() => {
										// Again on the open one: what is typed in it stays.
										if (proposal.id !== selectedId) show(proposal.id);
									}}
									actions={
										<MenuButton
											label={t("review.menuLabel", { target: targetLabel(proposal.target) })}
											getMenu={() => menuFor(view)}
										/>
									}
									{...contextMenuTrigger(() => menuFor(view))}
								/>
							);
						})}
					</List>
				)}
			</div>
			{selected ? (
				<PendingDetail
					key={selected.proposal.id}
					view={selected}
					busy={busy}
					outcome={outcome?.id === selected.proposal.id ? outcome : null}
					mode={mode}
					onMode={(next) => show(selected.proposal.id, next)}
					onApprove={() => void approve(selected)}
					onReject={(note) => void reject(selected, note)}
					onSave={(text) => void save(selected, text)}
					onClose={() => show(null)}
				/>
			) : null}
		</div>
	);
}
