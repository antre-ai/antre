// ── Edit dialog ─────────────────────────────────────────────
//
// Opened from a user message's Edit action (one turn) or with Esc Esc (pick
// a turn first). It rewinds the conversation, the code the agent changed
// since that message, or both.

import { useEffect, useRef, useState } from "preact/hooks";
import { t, useTranslation } from "../../i18n";
import { showToast } from "../../ui";
import { editFrom, editPickerOpen, editTarget, type RewindMode, type RewindPoint, runIdsFrom } from "./rewind";

function preview(text: string): string {
	const line = text.trim().split("\n")[0] || t("chat:edit.attachment");
	return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

interface EditChoiceProps {
	sessionKey: string;
	point: RewindPoint;
	points: RewindPoint[];
	onDone: () => void;
}

function EditChoice({ sessionKey, point, points, onDone }: EditChoiceProps) {
	const { t: chatT } = useTranslation("chat");
	const hasFileChanges = runIdsFrom(point, points).length > 0;
	const [mode, setMode] = useState<RewindMode>(hasFileChanges ? "both" : "conversation");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const confirmRef = useRef<HTMLButtonElement>(null);
	useEffect(() => confirmRef.current?.focus(), [point.index]);
	const confirm = async () => {
		setBusy(true);
		setError(null);
		try {
			await editFrom(sessionKey, point, points, mode);
			onDone();
		} catch (err) {
			setError(err instanceof Error ? err.message : chatT("edit.failed"));
			setBusy(false);
		}
	};
	const choices: { value: RewindMode; label: string; hint: string; needsFiles: boolean }[] = [
		{ value: "both", label: chatT("edit.modeBoth"), hint: chatT("edit.modeBothHint"), needsFiles: true },
		{
			value: "conversation",
			label: chatT("edit.modeConversation"),
			hint: chatT("edit.modeConversationHint"),
			needsFiles: false,
		},
		{ value: "code", label: chatT("edit.modeCode"), hint: chatT("edit.modeCodeHint"), needsFiles: true },
	];
	return (
		<div className="flex flex-col gap-3">
			<blockquote className="edit-quote m-0 text-sm border-l-2 border-line pl-2">{preview(point.text)}</blockquote>
			<fieldset className="flex flex-col gap-2 m-0 p-0 border-0">
				<legend className="text-xs text-ink-muted mb-1">{chatT("edit.modeLabel")}</legend>
				{choices.map((choice) => {
					const disabled = busy || (choice.needsFiles && !hasFileChanges);
					return (
						<label
							key={choice.value}
							className={`flex items-start gap-2 text-sm ${disabled ? "text-ink-muted" : "cursor-pointer"}`}
						>
							<input
								type="radio"
								name="rewind-mode"
								className="mt-0.5"
								value={choice.value}
								checked={mode === choice.value}
								disabled={disabled}
								onChange={() => setMode(choice.value)}
							/>
							<span>
								{choice.label}
								<span className="block text-xs text-ink-muted">{choice.hint}</span>
							</span>
						</label>
					);
				})}
				{hasFileChanges ? null : <div className="text-xs text-ink-muted">{chatT("edit.noFiles")}</div>}
			</fieldset>
			{point.hasAttachments ? <div className="text-xs text-ink-muted">{chatT("edit.attachmentsNote")}</div> : null}
			{error ? (
				<div className="text-xs text-state-error" role="alert">
					{error}
				</div>
			) : null}
			<div className="flex justify-end">
				<button ref={confirmRef} type="button" className="provider-btn" disabled={busy} onClick={() => void confirm()}>
					{mode === "code" ? chatT("edit.confirmCode") : chatT("edit.confirm")}
				</button>
			</div>
		</div>
	);
}

export function EditDialog() {
	const { t: chatT } = useTranslation("chat");
	const target = editTarget.value;
	const picker = editPickerOpen.value;
	const [picked, setPicked] = useState<RewindPoint | null>(null);
	const open = !!(target || picker);
	const close = () => {
		editTarget.value = null;
		editPickerOpen.value = null;
		setPicked(null);
	};
	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			close();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [open]);
	if (!open) return null;
	const sessionKey = (target || picker)?.sessionKey as string;
	const points = (target?.points || picker?.points || []) as RewindPoint[];
	const point = target?.point || picked;
	const title = point ? chatT("edit.title") : chatT("edit.pickTitle");
	return (
		<div
			className="provider-modal-backdrop"
			onClick={(e) => {
				if (e.target === e.currentTarget) close();
			}}
		>
			<div
				className="provider-modal edit-dialog w-[min(520px,94vw)]"
				role="dialog"
				aria-modal="true"
				aria-label={title}
			>
				<div className="provider-modal-header">
					<div className="provider-item-name">{title}</div>
					<button type="button" className="provider-btn provider-btn-secondary provider-btn-sm" onClick={close}>
						{chatT("edit.close")}
					</button>
				</div>
				<div className="provider-modal-body">
					{point ? (
						<EditChoice sessionKey={sessionKey} point={point} points={points} onDone={close} />
					) : points.length === 0 ? (
						<div className="text-sm text-ink-muted">{chatT("edit.empty")}</div>
					) : (
						<ul className="edit-turns m-0 p-0 list-none flex flex-col gap-1 max-h-[50vh] overflow-y-auto">
							{[...points].reverse().map((entry) => (
								<li key={entry.index}>
									<button
										type="button"
										className="edit-turn w-full text-left text-sm px-2 py-1.5 rounded-md border border-line bg-transparent cursor-pointer hover:bg-raised-2"
										onClick={() => setPicked(entry)}
									>
										{preview(entry.text)}
										{entry.runIds.length ? (
											<span className="text-xs text-ink-muted">{chatT("edit.hasChanges")}</span>
										) : null}
									</button>
								</li>
							))}
						</ul>
					)}
				</div>
			</div>
		</div>
	);
}

/** Toast an error from an edit action started outside the dialog. */
export function reportEditError(err: unknown): void {
	showToast(err instanceof Error ? err.message : t("chat:edit.failed"), "error");
}
