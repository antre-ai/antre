// ── Edit dialog ─────────────────────────────────────────────
//
// Opened from a user message's Edit action when files changed since that
// message (one turn), or with Esc Esc (pick a turn first). It rewinds the
// conversation, the code the agent changed since that message, or both.
// Laid out like the "Rewind picker" screen of the Antre mockups.

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { t, useTranslation } from "../../i18n";
import { showToast } from "../../ui";
import { editFrom, editPickerOpen, editTarget, filesChangedFrom, type RewindMode, type RewindPoint } from "./rewind";
import { versionFilesPrompt } from "./versions";

function preview(text: string): string {
	const line = text.trim().split("\n")[0] || t("chat:edit.attachment");
	return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

interface RewindModalProps {
	title: string;
	shortcut?: string;
	onClose: () => void;
	children: ComponentChildren;
}

/** The scrim and frame shared by the edit and version dialogs. */
function RewindModal({ title, shortcut, onClose, children }: RewindModalProps) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			onClose();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [onClose]);
	return (
		<div
			className="an-scrim rewind-scrim"
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
		>
			<div className="an-modal rewind-dialog" role="dialog" aria-modal="true" aria-label={title}>
				<div className="an-modal__head">
					<span className="an-i an-i-rewind an-i--lg" aria-hidden="true" />
					<span className="an-modal__title">{title}</span>
					{shortcut ? <span className="an-kbd">{shortcut}</span> : null}
				</div>
				{children}
			</div>
		</div>
	);
}

interface ChoiceCardProps {
	name: string;
	title: string;
	meta: string;
	selected: boolean;
	disabled?: boolean;
	onSelect: () => void;
}

function ChoiceCard({ name, title, meta, selected, disabled = false, onSelect }: ChoiceCardProps) {
	return (
		<label className={`an-choice${selected ? " is-selected" : ""}${disabled ? " is-disabled" : ""}`}>
			<input
				type="radio"
				className="rewind-choice-input"
				name={name}
				checked={selected}
				disabled={disabled}
				onChange={onSelect}
			/>
			<span className="an-choice__tick" aria-hidden="true">
				<span className="an-i an-i-check an-i--sm" />
			</span>
			<span className="an-choice__title">{title}</span>
			<span className="an-choice__meta">{meta}</span>
		</label>
	);
}

interface ModalFootProps {
	hint: string;
	busy: boolean;
	confirmLabel: string;
	onCancel: () => void;
	onConfirm: () => void;
	confirmRef?: { current: HTMLButtonElement | null };
}

function ModalFoot({ hint, busy, confirmLabel, onCancel, onConfirm, confirmRef }: ModalFootProps) {
	const { t: chatT } = useTranslation("chat");
	return (
		<div className="an-modal__foot">
			<span className="an-hint an-grow">{hint}</span>
			<button type="button" className="an-btn" onClick={onCancel}>
				{chatT("edit.cancel")}
			</button>
			<button ref={confirmRef} type="button" className="an-btn an-btn--primary" disabled={busy} onClick={onConfirm}>
				<span className="an-i an-i-rewind an-i--sm" aria-hidden="true" />
				{confirmLabel}
				<span className="an-kbd" aria-hidden="true">
					↵
				</span>
			</button>
		</div>
	);
}

interface EditChoiceProps {
	sessionKey: string;
	point: RewindPoint;
	points: RewindPoint[];
	onDone: () => void;
}

function EditChoice({ sessionKey, point, points, onDone }: EditChoiceProps) {
	const { t: chatT } = useTranslation("chat");
	const hasFileChanges = filesChangedFrom(point, points);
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
	const choices: { value: RewindMode; label: string; meta: string; needsFiles: boolean }[] = [
		{ value: "both", label: chatT("edit.modeBoth"), meta: chatT("edit.modeBothMeta"), needsFiles: true },
		{
			value: "conversation",
			label: chatT("edit.modeConversation"),
			meta: chatT("edit.modeConversationMeta"),
			needsFiles: false,
		},
		{ value: "code", label: chatT("edit.modeCode"), meta: chatT("edit.modeCodeMeta"), needsFiles: true },
	];
	const hint = point.hasAttachments ? chatT("edit.attachmentsNote") : chatT("edit.keptHint");
	return (
		<>
			<div className="rewind-dialog-body">
				<blockquote className="rewind-quote">“{preview(point.text)}”</blockquote>
				<span className="an-label">{chatT("edit.modeLabel")}</span>
				<div className="an-choices rewind-modes" role="radiogroup" aria-label={chatT("edit.modeLabel")}>
					{choices.map((choice) => (
						<ChoiceCard
							key={choice.value}
							name="rewind-mode"
							title={choice.label}
							meta={choice.meta}
							selected={mode === choice.value}
							disabled={busy || (choice.needsFiles && !hasFileChanges)}
							onSelect={() => setMode(choice.value)}
						/>
					))}
				</div>
				{hasFileChanges ? null : <span className="an-hint">{chatT("edit.noFiles")}</span>}
				{error ? (
					<span className="an-hint is-error" role="alert">
						{error}
					</span>
				) : null}
			</div>
			<ModalFoot
				hint={hint}
				busy={busy}
				confirmLabel={mode === "code" ? chatT("edit.confirmCode") : chatT("edit.confirm")}
				onCancel={onDone}
				onConfirm={() => void confirm()}
				confirmRef={confirmRef}
			/>
		</>
	);
}

interface TurnPickerProps {
	points: RewindPoint[];
	onPick: (point: RewindPoint) => void;
	onCancel: () => void;
}

function TurnPicker({ points, onPick, onCancel }: TurnPickerProps) {
	const { t: chatT } = useTranslation("chat");
	const cancel = (
		<div className="an-modal__foot">
			<span className="an-grow" />
			<button type="button" className="an-btn" onClick={onCancel}>
				{chatT("edit.cancel")}
			</button>
		</div>
	);
	if (points.length === 0) {
		return (
			<>
				<div className="rewind-dialog-body an-muted">{chatT("edit.empty")}</div>
				{cancel}
			</>
		);
	}
	return (
		<>
			<div className="rewind-dialog-body rewind-turns">
				{[...points].reverse().map((entry) => (
					<button key={entry.index} type="button" className="an-choice rewind-turn" onClick={() => onPick(entry)}>
						<span className="an-choice__title">“{preview(entry.text)}”</span>
						<span className="an-choice__meta">
							{filesChangedFrom(entry, points) ? chatT("edit.filesChangedSince") : chatT("edit.noFilesSince")}
						</span>
					</button>
				))}
			</div>
			{cancel}
		</>
	);
}

export function EditDialog() {
	const { t: chatT } = useTranslation("chat");
	const target = editTarget.value;
	const picker = editPickerOpen.value;
	const [picked, setPicked] = useState<RewindPoint | null>(null);
	if (!(target || picker)) return <VersionFilesDialog />;
	const close = () => {
		editTarget.value = null;
		editPickerOpen.value = null;
		setPicked(null);
	};
	const sessionKey = (target || picker)?.sessionKey as string;
	const points = (target?.points || picker?.points || []) as RewindPoint[];
	const point = target?.point || picked;
	return (
		<RewindModal
			title={point ? chatT("edit.title") : chatT("edit.pickTitle")}
			shortcut={picker ? "Esc Esc" : undefined}
			onClose={close}
		>
			{point ? (
				<EditChoice sessionKey={sessionKey} point={point} points={points} onDone={close} />
			) : (
				<TurnPicker points={points} onPick={setPicked} onCancel={close} />
			)}
		</RewindModal>
	);
}

/** Asked before switching versions when the agent has written files. */
function VersionFilesDialog() {
	const { t: chatT } = useTranslation("chat");
	const prompt = versionFilesPrompt.value;
	const [restore, setRestore] = useState(true);
	const confirmRef = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!prompt) return;
		setRestore(true);
		confirmRef.current?.focus();
	}, [prompt]);
	if (!prompt) return null;
	const answer = (mode: "restore" | "keep" | null) => {
		versionFilesPrompt.value = null;
		prompt.resolve(mode);
	};
	return (
		<RewindModal title={chatT("versions.title")} onClose={() => answer(null)}>
			<div className="rewind-dialog-body">
				<span className="an-label">{chatT("versions.filesLabel")}</span>
				<div className="an-choices rewind-modes rewind-modes--two" role="radiogroup">
					<ChoiceCard
						name="version-files"
						title={chatT("versions.restoreFiles")}
						meta={chatT("versions.restoreFilesMeta")}
						selected={restore}
						onSelect={() => setRestore(true)}
					/>
					<ChoiceCard
						name="version-files"
						title={chatT("versions.keepFiles")}
						meta={chatT("versions.keepFilesMeta")}
						selected={!restore}
						onSelect={() => setRestore(false)}
					/>
				</div>
			</div>
			<ModalFoot
				hint={chatT("versions.confirmFiles")}
				busy={false}
				confirmLabel={chatT("versions.switch")}
				onCancel={() => answer(null)}
				onConfirm={() => answer(restore ? "restore" : "keep")}
				confirmRef={confirmRef}
			/>
		</RewindModal>
	);
}

/** Toast an error from an edit action started outside the dialog. */
export function reportEditError(err: unknown): void {
	showToast(err instanceof Error ? err.message : t("chat:edit.failed"), "error");
}
