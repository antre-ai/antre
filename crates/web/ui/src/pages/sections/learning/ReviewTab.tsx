// ── Pending learned changes: list, detail pane, approve/reject/edit ─

import type { VNode } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Badge, EmptyState, Loading } from "../../../components/forms";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../../components/ui/Menu";
import { formatDateTime } from "../../../format";
import { useTranslation } from "../../../i18n";
import {
	addedText,
	type LearningOrigin,
	learningApi,
	learningRevision,
	type PendingView,
	refreshLearningStatus,
	targetLabel,
} from "../../../stores/learning-store";
import { targetValue } from "../../../typed-events";
import { showToast } from "../../../ui";
import { DiffView, LearningPane } from "./LearningPane";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

function originLabel(origin: LearningOrigin, t: Translate): string {
	if (origin.kind === "review") return t("origin.review", { session: origin.session_key });
	return t(`origin.${origin.kind}`);
}

interface DetailProps {
	view: PendingView;
	busy: boolean;
	editing: boolean;
	onEdit: (editing: boolean) => void;
	onApprove: () => void;
	onReject: (note: string) => void;
	onSave: (text: string) => void;
	onClose: () => void;
}

function PendingDetail({ view, busy, editing, onEdit, onApprove, onReject, onSave, onClose }: DetailProps): VNode {
	const { t } = useTranslation("learning");
	const { proposal } = view;
	const editable = addedText(proposal.change);
	// Null until something is typed, so that an answer that arrives late never replaces typed text.
	const [typed, setTyped] = useState<string | null>(null);
	const draft = typed ?? editable ?? "";
	const [rejecting, setRejecting] = useState(false);
	const [note, setNote] = useState("");
	useEffect(() => {
		if (!editing) setTyped(null);
	}, [editing]);

	const footer = editing ? (
		<>
			<button type="button" className="provider-btn provider-btn-secondary" onClick={() => onEdit(false)}>
				{t("actions.cancel")}
			</button>
			<button type="button" className="provider-btn" disabled={busy || !draft.trim()} onClick={() => onSave(draft)}>
				{t("actions.saveEdit")}
			</button>
		</>
	) : rejecting ? (
		<>
			<button type="button" className="provider-btn provider-btn-secondary" onClick={() => setRejecting(false)}>
				{t("actions.cancel")}
			</button>
			<button type="button" className="provider-btn provider-btn-danger" disabled={busy} onClick={() => onReject(note)}>
				{t("actions.confirmReject")}
			</button>
		</>
	) : (
		<>
			<button
				type="button"
				className="provider-btn provider-btn-secondary"
				disabled={busy}
				onClick={() => setRejecting(true)}
			>
				{t("actions.reject")}
			</button>
			{editable === null ? null : (
				<button
					type="button"
					className="provider-btn provider-btn-secondary"
					disabled={busy}
					onClick={() => onEdit(true)}
				>
					{t("actions.edit")}
				</button>
			)}
			<button type="button" className="provider-btn" disabled={busy || !!view.problem} onClick={onApprove}>
				{t("actions.approve")}
			</button>
		</>
	);

	return (
		<LearningPane title={targetLabel(proposal.target)} onClose={onClose} footer={footer}>
			<p className="text-body text-ink">{proposal.reason}</p>
			<p className="text-small text-ink-muted">
				{t(`verb.${proposal.change.op}`)} · {originLabel(proposal.origin, t)} · {formatDateTime(proposal.created_at)}
			</p>
			{view.stale ? (
				<p className="learning-notice learning-notice-warn" role="note">
					{t("review.stale")}
				</p>
			) : null}
			{view.problem ? (
				<p className="learning-notice learning-notice-error" role="alert">
					{t("review.problem", { problem: view.problem })}
				</p>
			) : null}
			{editing ? (
				<label className="flex flex-col gap-1 text-small text-ink-muted">
					{t("review.editLabel")}
					<textarea
						className="learning-edit"
						value={draft}
						rows={12}
						onInput={(e) => setTyped(targetValue(e))}
						// biome-ignore lint/a11y/noAutofocus: the editor opens on an explicit Edit click
						autoFocus
					/>
				</label>
			) : (
				<DiffView diff={view.diff} label={t("diff.label")} />
			)}
			{rejecting ? (
				<label className="flex flex-col gap-1 text-small text-ink-muted">
					{t("review.rejectNote")}
					<input
						className="learning-input"
						value={note}
						onInput={(e) => setNote(targetValue(e))}
						placeholder={t("review.rejectNotePlaceholder")}
					/>
				</label>
			) : null}
		</LearningPane>
	);
}

export function ReviewTab(): VNode {
	const { t } = useTranslation("learning");
	const [items, setItems] = useState<PendingView[] | null>(null);
	const [error, setError] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [editing, setEditing] = useState(false);
	const [busy, setBusy] = useState(false);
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

	const run = useCallback(
		async (action: () => Promise<unknown>, success: string) => {
			setBusy(true);
			try {
				await action();
				showToast(success, "success");
				setEditing(false);
				load();
				void refreshLearningStatus();
				return true;
			} catch (err) {
				showToast((err as Error).message, "error");
				return false;
			} finally {
				setBusy(false);
			}
		},
		[load],
	);

	const approve = (view: PendingView) =>
		run(() => learningApi.approve(view.proposal.id), t("review.approved")).then((ok) => {
			if (ok && selectedId === view.proposal.id) setSelectedId(null);
		});
	const reject = (view: PendingView, note = "") =>
		run(() => learningApi.reject(view.proposal.id, note.trim() || undefined), t("review.rejected")).then((ok) => {
			if (ok && selectedId === view.proposal.id) setSelectedId(null);
		});
	const save = (view: PendingView, text: string) =>
		run(() => learningApi.revise(view.proposal.id, text), t("review.saved"));

	const menuFor = (view: PendingView): MenuSpec => ({
		label: t("review.menuLabel", { target: targetLabel(view.proposal.target) }),
		items: [
			{
				id: "approve",
				label: t("actions.approve"),
				icon: "icon-checkmark",
				disabled: !!view.problem,
				onSelect: () => void approve(view),
			},
			...(addedText(view.proposal.change) === null
				? []
				: [
						{
							id: "edit",
							label: t("actions.edit"),
							icon: "icon-pencil",
							onSelect: () => {
								setSelectedId(view.proposal.id);
								setEditing(true);
							},
						},
					]),
			{
				id: "reject",
				label: t("actions.reject"),
				icon: "icon-x",
				danger: true,
				separatorBefore: true,
				onSelect: () => void reject(view),
			},
		],
	});

	if (error) return <p className="learning-notice learning-notice-error">{error}</p>;
	if (!items) return <Loading message={t("loading")} />;

	return (
		<div className={`learning-split ${selected ? "has-pane" : ""}`}>
			<div className="learning-list-col">
				{items.length === 0 ? (
					<EmptyState message={t("review.empty")} />
				) : (
					<ul className="learning-list" aria-label={t("review.listLabel")}>
						{items.map((view) => {
							const { proposal } = view;
							const active = proposal.id === selectedId;
							return (
								<li
									key={proposal.id}
									className={`learning-row ${active ? "active" : ""}`}
									{...contextMenuTrigger(() => menuFor(view))}
								>
									<button
										type="button"
										className="learning-row-main"
										aria-current={active ? "true" : undefined}
										onClick={() => {
											setSelectedId(proposal.id);
											setEditing(false);
										}}
									>
										<span className="learning-row-title">
											<span className="truncate">{targetLabel(proposal.target)}</span>
											<Badge label={t(`verb.${proposal.change.op}`)} />
											{view.stale ? <Badge label={t("review.staleBadge")} variant="warning" /> : null}
											{view.problem ? <Badge label={t("review.problemBadge")} variant="error" /> : null}
										</span>
										<span className="learning-row-meta">{proposal.reason}</span>
										<span className="learning-row-meta">
											{originLabel(proposal.origin, t)} · {formatDateTime(proposal.created_at)}
										</span>
									</button>
									<MenuButton
										label={t("review.menuLabel", { target: targetLabel(proposal.target) })}
										getMenu={() => menuFor(view)}
									/>
								</li>
							);
						})}
					</ul>
				)}
			</div>
			{selected ? (
				<PendingDetail
					key={selected.proposal.id}
					view={selected}
					busy={busy}
					editing={editing}
					onEdit={setEditing}
					onApprove={() => void approve(selected)}
					onReject={(note) => void reject(selected, note)}
					onSave={(text) => void save(selected, text)}
					onClose={() => {
						setSelectedId(null);
						setEditing(false);
					}}
				/>
			) : null}
		</div>
	);
}
