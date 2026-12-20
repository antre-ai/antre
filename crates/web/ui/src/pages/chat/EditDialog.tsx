// ── Edit dialog ─────────────────────────────────────────────
//
// Opened from a user message's Edit action when files changed since that
// message (one turn), or with Esc Esc (pick a turn first). It rewinds the
// conversation, the code the agent changed since that message, or both.

import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { ChoiceCards } from "../../components/ui/ChoiceCards";
import { Dialog } from "../../components/ui/Dialog";
import { Field } from "../../components/ui/Field";
import { Kbd } from "../../components/ui/Kbd";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { EmptyState } from "../../components/ui/States";
import { t, useTranslation } from "../../i18n";
import { reasonOf, withReason } from "../../refusal";
import { showToast } from "../../ui";
import { editFrom, editPickerOpen, editTarget, filesChangedFrom, type RewindMode, type RewindPoint } from "./rewind";
import { versionFilesPrompt } from "./versions";

function preview(text: string): string {
	const line = text.trim().split("\n")[0] || t("chat:edit.attachment");
	return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

interface TurnListProps {
	points: RewindPoint[];
	onPick: (point: RewindPoint) => void;
}

function TurnList({ points, onPick }: TurnListProps) {
	const { t: chatT } = useTranslation("chat");
	if (points.length === 0) return <EmptyState compact title={chatT("edit.empty")} />;
	return (
		<List>
			{[...points].reverse().map((entry) => (
				<ListRow
					key={entry.index}
					className="rewind-turn"
					title={chatT("edit.quote", { text: preview(entry.text) })}
					meta={filesChangedFrom(entry, points) ? chatT("edit.filesChangedSince") : chatT("edit.noFilesSince")}
					onSelect={() => onPick(entry)}
				/>
			))}
		</List>
	);
}

interface RewindChoiceProps {
	point: RewindPoint;
	hasFileChanges: boolean;
	mode: RewindMode;
	onMode: (mode: RewindMode) => void;
	disabled: boolean;
}

function RewindChoice({ point, hasFileChanges, mode, onMode, disabled }: RewindChoiceProps) {
	const { t: chatT } = useTranslation("chat");
	return (
		<>
			<blockquote className="rewind-quote">{chatT("edit.quote", { text: preview(point.text) })}</blockquote>
			<Field label={chatT("edit.modeLabel")} hint={hasFileChanges ? undefined : chatT("edit.noFiles")}>
				<ChoiceCards
					layout="list"
					value={mode}
					onChange={onMode}
					disabled={disabled}
					options={[
						{
							value: "both",
							title: chatT("edit.modeBoth"),
							meta: chatT("edit.modeBothMeta"),
							disabled: !hasFileChanges,
						},
						{ value: "conversation", title: chatT("edit.modeConversation"), meta: chatT("edit.modeConversationMeta") },
						{
							value: "code",
							title: chatT("edit.modeCode"),
							meta: chatT("edit.modeCodeMeta"),
							disabled: !hasFileChanges,
						},
					]}
				/>
			</Field>
			<Notice compact tone={point.hasAttachments ? "warn" : "neutral"}>
				{chatT(point.hasAttachments ? "edit.attachmentsNote" : "edit.keptHint")}
			</Notice>
		</>
	);
}

interface OpenEditDialogProps {
	sessionKey: string;
	points: RewindPoint[];
	/** The message to edit; without one the dialog starts with the list of messages. */
	target: RewindPoint | null;
	onClose: () => void;
}

function OpenEditDialog({ sessionKey, points, target, onClose }: OpenEditDialogProps) {
	const { t: chatT } = useTranslation("chat");
	const [picked, setPicked] = useState<RewindPoint | null>(null);
	const [chosenMode, setChosenMode] = useState<RewindMode | null>(null);
	const [busy, setBusy] = useState(false);
	const [failure, setFailure] = useState<{ error: string; reason: string } | null>(null);
	const confirmRef = useRef<HTMLButtonElement>(null);
	const point = target ?? picked;
	const hasFileChanges = point !== null && filesChangedFrom(point, points);
	const mode = chosenMode ?? (hasFileChanges ? "both" : "conversation");
	useEffect(() => confirmRef.current?.focus(), [point?.index]);

	const confirm = async () => {
		if (!point) return;
		setBusy(true);
		setFailure(null);
		try {
			await editFrom(sessionKey, point, points, mode);
			onClose();
		} catch (cause) {
			setFailure({ error: chatT(mode === "code" ? "edit.restoreFailed" : "edit.failed"), reason: reasonOf(cause) });
			setBusy(false);
		}
	};

	return (
		<Dialog
			open
			onClose={onClose}
			dismissible={!busy}
			title={chatT(point ? "edit.title" : "edit.pickTitle")}
			message={<FormMessage {...failure} />}
			footerStart={
				target ? undefined : (
					<span aria-hidden="true">
						<Kbd keys={["Esc"]} /> <Kbd keys={["Esc"]} />
					</span>
				)
			}
			footer={
				<>
					{/* The server is at work: it would finish whatever one presses here. */}
					<Button onClick={busy ? undefined : onClose} aria-disabled={busy || undefined}>
						{chatT("edit.cancel")}
					</Button>
					{point ? (
						<Button ref={confirmRef} variant="primary" icon="rewind" busy={busy} onClick={() => void confirm()}>
							{chatT(mode === "code" ? "edit.confirmCode" : "edit.confirm")}
						</Button>
					) : null}
				</>
			}
		>
			{point ? (
				<RewindChoice {...{ point, hasFileChanges, mode }} disabled={busy} onMode={setChosenMode} />
			) : (
				<TurnList points={points} onPick={setPicked} />
			)}
		</Dialog>
	);
}

export function EditDialog() {
	const target = editTarget.value;
	const picker = editPickerOpen.value;
	const source = target ?? picker;
	if (!source) return <VersionFilesDialog />;
	const close = () => {
		editTarget.value = null;
		editPickerOpen.value = null;
	};
	return (
		<OpenEditDialog
			sessionKey={source.sessionKey}
			points={source.points}
			target={target?.point ?? null}
			onClose={close}
		/>
	);
}

type VersionFiles = "restore" | "keep";

/** Asked before switching versions when the agent has written files. */
function VersionFilesDialog() {
	const { t: chatT } = useTranslation("chat");
	const prompt = versionFilesPrompt.value;
	const [files, setFiles] = useState<VersionFiles>("restore");
	useEffect(() => {
		if (prompt) setFiles("restore");
	}, [prompt]);
	if (!prompt) return null;
	const answer = (choice: VersionFiles | null) => {
		versionFilesPrompt.value = null;
		prompt.resolve(choice);
	};
	return (
		<Dialog
			open
			onClose={() => answer(null)}
			title={chatT("versions.title")}
			footer={
				<>
					<Button onClick={() => answer(null)}>{chatT("edit.cancel")}</Button>
					<Button variant="primary" icon="rewind" data-autofocus onClick={() => answer(files)}>
						{chatT("versions.switch")}
					</Button>
				</>
			}
		>
			<Field label={chatT("versions.filesLabel")}>
				<ChoiceCards
					layout="list"
					value={files}
					onChange={setFiles}
					options={[
						{ value: "restore", title: chatT("versions.restoreFiles"), meta: chatT("versions.restoreFilesMeta") },
						{ value: "keep", title: chatT("versions.keepFiles"), meta: chatT("versions.keepFilesMeta") },
					]}
				/>
			</Field>
			{files === "restore" ? (
				<Notice compact tone="warn">
					{chatT("versions.confirmFiles")}
				</Notice>
			) : null}
		</Dialog>
	);
}

/** For an edit started outside the dialog. */
export function reportEditError(cause: unknown): void {
	showToast(withReason(t("chat:edit.failed"), cause), "error");
}
