// ── Antre data import/export section ─────────────────────────

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Actions, Card } from "../../components/ui/Card";
import { Checkbox, RadioGroup } from "../../components/ui/Checkbox";
import { Disclosure } from "../../components/ui/Disclosure";
import { DropZone } from "../../components/ui/Files";
import { KeyValue } from "../../components/ui/KeyValue";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { formatBytes, formatDateTime, formatList } from "../../format";
import { t } from "../../i18n";
import { useFailure } from "../../outcomes";
import { fetchOrThrow, reasonOf, withReason } from "../../refusal";
import { serverText } from "../../server-text";
import { clearAllSessions } from "../../sessions";
import { showToast } from "../../ui";

interface ImportedItem {
	category: string;
	path: string;
	action: string;
}

interface ImportPreview {
	manifest: {
		format_version: number;
		antre_version: string;
		created_at: string;
		inventory: {
			config_files: string[];
			workspace_files: string[];
			has_antre_db: boolean;
			has_memory_db: boolean;
			session_files: string[];
			media_files: string[];
			managed_files: {
				files: string[];
				directories: string[];
				total_bytes: number;
			};
		};
	};
	imported: ImportedItem[];
	skipped: ImportedItem[];
	warnings: string[];
}

type ConflictPolicy = "skip" | "overwrite";

interface ImportFailure {
	title: string;
	reason: string;
}

/** What is already on this server among the files of the archive, and what would happen to it. */
function collisionsOf(preview: ImportPreview): { skipped: ImportedItem[]; overwritten: ImportedItem[] } {
	const having = (action: string): ImportedItem[] => preview.skipped.filter((item) => item.action === action);
	return { skipped: having("would skip (exists)"), overwritten: having("would overwrite") };
}

export function AntreDataSection(): VNode {
	return (
		<div className="flex flex-col gap-6">
			<ExportSection />
			<ImportDataSection />
			<DeleteAllSessionsCard />
		</div>
	);
}

// ── Delete all sessions ───────────────────────────────────────

function DeleteAllSessionsCard(): VNode {
	const [deleting, setDeleting] = useState(false);
	const [failure, setFailure] = useFailure();

	async function onDelete(): Promise<void> {
		setDeleting(true);
		setFailure(null);
		const cleared = await clearAllSessions();
		setDeleting(false);
		if (!cleared) return;
		const { deleted, left, refused } = cleared;
		if (refused) setFailure(withReason(t("settings:config.sessionsNotDeleted"), refused));
		else if (left) setFailure(t("settings:config.sessionsLeft", { count: left }));
		if (deleted) showToast(t("settings:config.sessionsDeleted", { count: deleted }), "success");
		else if (!(refused || left)) showToast(t("settings:config.noSessionToDelete"), "info");
	}

	return (
		<Card
			tone="danger"
			title={t("settings:security.dangerZone")}
			footer={
				<>
					<FormMessage error={failure} />
					<Button variant="danger" icon="trash" onClick={onDelete} busy={deleting}>
						{deleting ? t("skills:deleting") : t("settings:config.deleteSessions")}
					</Button>
				</>
			}
		>
			<p className="text-body">{t("settings:config.deleteSessionsHint")}</p>
		</Card>
	);
}

// ── Export ────────────────────────────────────────────────────

function ExportSection(): VNode {
	const [includeKeys, setIncludeKeys] = useState(true);
	const [includeMedia, setIncludeMedia] = useState(false);
	const [includeFiles, setIncludeFiles] = useState(false);
	const [exporting, setExporting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	function doExport(): void {
		setExporting(true);
		setError(null);
		const params = new URLSearchParams();
		params.set("include_provider_keys", String(includeKeys));
		params.set("include_media", String(includeMedia));
		params.set("include_files", String(includeFiles));

		const frame = document.createElement("iframe");
		frame.className = "hidden";
		frame.title = t("settings:data.backupFrame");
		frame.addEventListener("load", () => {
			if (frame.contentWindow?.location.href === "about:blank") return;
			const responseText = frame.contentDocument?.body.textContent?.trim();
			if (responseText) setError(responseText.slice(0, 500));
			frame.remove();
		});
		frame.src = `/api/data/export?${params.toString()}`;
		document.body.append(frame);
		requestAnimationFrame(() => setExporting(false));
	}

	return (
		<Section title={t("skills:export")} hint={t("settings:data.exportHint")}>
			<div className="flex flex-col gap-2">
				<Checkbox label={t("settings:data.includeKeys")} checked={includeKeys} onChange={setIncludeKeys} />
				<Checkbox label={t("settings:data.includeMedia")} checked={includeMedia} onChange={setIncludeMedia} />
				<Checkbox
					label={t("settings:data.includeFiles")}
					hint={t("settings:data.filesHint")}
					checked={includeFiles}
					onChange={setIncludeFiles}
				/>
			</div>
			<Actions>
				<Button variant="primary" busy={exporting} onClick={doExport}>
					{exporting ? t("skills:exporting") : t("settings:data.download")}
				</Button>
				<FormMessage error={error} />
			</Actions>
		</Section>
	);
}

// ── Import ───────────────────────────────────────────────────

function ImportDataSection(): VNode {
	const [conflict, setConflict] = useState<ConflictPolicy>("skip");
	const [uploading, setUploading] = useState(false);
	const [applying, setApplying] = useState(false);
	const [preview, setPreview] = useState<ImportPreview | null>(null);
	const [result, setResult] = useState<ImportPreview | null>(null);
	const [failure, setFailure] = useState<ImportFailure | null>(null);
	const [selectedFile, setSelectedFile] = useState<File | null>(null);
	const previewController = useRef<AbortController | null>(null);
	const previewGeneration = useRef(0);
	const previewedFile = useRef<File | null>(null);
	const previewedConflict = useRef<ConflictPolicy | null>(null);

	useEffect(() => () => previewController.current?.abort(), []);

	function onFileSelect(file: File): void {
		previewController.current?.abort();
		previewGeneration.current += 1;
		previewedFile.current = null;
		previewedConflict.current = null;
		setSelectedFile(file);
		setPreview(null);
		setResult(null);
		setFailure(null);
		doPreview(file, conflict);
	}

	function onConflictChange(next: ConflictPolicy): void {
		setConflict(next);
		setPreview(null);
		if (selectedFile) doPreview(selectedFile, next);
	}

	function failPreview(cause: unknown): void {
		setFailure({ title: t("common:errors.previewFailed"), reason: reasonOf(cause) });
	}

	function doPreview(file: File, strategy: ConflictPolicy): void {
		previewController.current?.abort();
		const controller = new AbortController();
		previewController.current = controller;
		const generation = previewGeneration.current + 1;
		previewGeneration.current = generation;
		previewedFile.current = null;
		previewedConflict.current = null;
		setPreview(null);
		setUploading(true);
		setFailure(null);
		fetchOrThrow(`/api/data/import/preview?conflict=${strategy}`, {
			method: "POST",
			headers: { "Content-Type": "application/gzip" },
			body: file,
			signal: controller.signal,
		})
			.then((res) => res.json())
			.then((data: ImportPreview) => {
				if (controller.signal.aborted || previewGeneration.current !== generation) return;
				setPreview(data);
				previewedFile.current = file;
				previewedConflict.current = strategy;
			})
			.catch((e: Error) => {
				if (e.name !== "AbortError" && previewGeneration.current === generation) failPreview(e);
			})
			.finally(() => {
				if (previewGeneration.current === generation) setUploading(false);
			});
	}

	function failImport(cause: unknown): void {
		setFailure({ title: t("common:errors.importFailed"), reason: reasonOf(cause) });
	}

	/** Yes at once when nothing that is here would be lost. */
	async function confirmOverwrite(previewed: ImportPreview): Promise<boolean> {
		const { inventory } = previewed.manifest;
		const databases = inventory.has_antre_db || inventory.has_memory_db;
		const count = collisionsOf(previewed).overwritten.length;
		if (conflict !== "overwrite" || !(databases || count)) return true;
		const answer = await confirmAction({
			title: t("settings:data.overwriteTitle"),
			text: (
				<>
					{count > 0 ? <p className="m-0">{t("settings:data.overwriteFiles", { count })}</p> : null}
					{databases ? <p className="m-0">{t("settings:data.overwriteDatabases")}</p> : null}
					<p className="m-0">{t("settings:data.overwriteLoss")}</p>
				</>
			),
			confirmLabel: t("settings:data.overwriteAndImport"),
			tone: "danger",
		});
		return answer !== null;
	}

	async function doApply(): Promise<void> {
		if (!(selectedFile && preview)) return;
		if (previewedFile.current !== selectedFile || previewedConflict.current !== conflict) {
			failImport(t("settings:data.previewFirst"));
			return;
		}
		if (!(await confirmOverwrite(preview))) return;
		setApplying(true);
		setFailure(null);
		fetchOrThrow(`/api/data/import?conflict=${conflict}`, {
			method: "POST",
			headers: { "Content-Type": "application/gzip" },
			body: selectedFile,
		})
			.then((res) => res.json())
			.then((data: ImportPreview) => {
				setResult(data);
				setPreview(null);
			})
			.catch(failImport)
			.finally(() => setApplying(false));
	}

	return (
		<Section title={t("settings:data.importTitle")} hint={t("settings:data.importHint")}>
			<RadioGroup
				label={t("settings:data.onConflict")}
				value={conflict}
				onChange={onConflictChange}
				options={[
					{ value: "skip", label: t("settings:data.skipExisting"), hint: t("settings:data.skipHint") },
					{ value: "overwrite", label: t("settings:data.overwrite"), hint: t("settings:data.overwriteHint") },
				]}
			/>
			<DropZone
				label={selectedFile ? selectedFile.name : t("settings:data.dropHint")}
				hint={selectedFile ? formatBytes(selectedFile.size) : undefined}
				accept=".tar.gz,.tgz"
				onPick={([file]) => onFileSelect(file)}
			/>
			{uploading ? <Loading /> : null}
			{failure ? (
				<Notice tone="error" title={failure.title}>
					{failure.reason}
				</Notice>
			) : null}
			{preview ? <PreviewCard preview={preview} onApply={doApply} applying={applying} /> : null}
			{result ? <ImportResult result={result} /> : null}
		</Section>
	);
}

// ── Preview ──────────────────────────────────────────────────

function Warnings({ warnings }: { warnings: string[] }): VNode | null {
	if (warnings.length === 0) return null;
	return (
		<Notice tone="warn" title={t("settings:data.warnings")}>
			{warnings.map((warning) => (
				<div key={warning}>{warning}</div>
			))}
		</Notice>
	);
}

interface PreviewCardProps {
	preview: ImportPreview;
	onApply: () => void;
	applying: boolean;
}

function PreviewCard({ preview, onApply, applying }: PreviewCardProps): VNode {
	const { manifest, warnings } = preview;
	const { inventory } = manifest;
	const { skipped, overwritten } = collisionsOf(preview);
	const already = [...skipped, ...overwritten];
	const collisions = [
		skipped.length > 0 ? t("settings:data.willSkip", { count: skipped.length }) : null,
		overwritten.length > 0 ? t("settings:data.willOverwrite", { count: overwritten.length }) : null,
	].filter((value): value is string => value !== null);
	const yesNo = (value: boolean): string => t(value ? "common:status.yes" : "common:status.no");
	return (
		<Card
			title={t("settings:data.preview")}
			meta={`Antre ${manifest.antre_version} — ${formatDateTime(manifest.created_at)}`}
			footer={
				<Button variant="primary" busy={applying} onClick={onApply}>
					{applying ? t("settings:data.importing") : t("settings:data.applyImport")}
				</Button>
			}
		>
			<div className="flex flex-col gap-3">
				<KeyValue
					items={[
						{ label: t("settings:data.configFiles"), value: inventory.config_files.length },
						{ label: t("settings:data.workspaceFiles"), value: inventory.workspace_files.length },
						{ label: "antre.db", value: yesNo(inventory.has_antre_db) },
						{ label: "memory.db", value: yesNo(inventory.has_memory_db) },
						{
							label: t("settings:data.sessions"),
							value: inventory.session_files.filter((file) => file.endsWith(".jsonl")).length,
						},
						{ label: t("settings:data.mediaFiles"), value: inventory.media_files.length },
						{
							label: t("settings:data.managedFiles"),
							value: t("settings:data.filesAndSize", {
								count: inventory.managed_files.files.length,
								size: formatBytes(inventory.managed_files.total_bytes),
							}),
						},
						...(collisions.length > 0 ? [{ label: t("settings:data.collisions"), value: formatList(collisions) }] : []),
					]}
				/>
				<ItemList label={t("settings:data.alreadyHere", { count: already.length })} items={already} />
				<Warnings warnings={warnings} />
			</div>
		</Card>
	);
}

// ── Result ───────────────────────────────────────────────────

const MERGED_ROWS = /^merged (\d+) rows$/;

/** What the server did with an item. It adds a reason in brackets: "skipped (exists)". */
function actionText(action: string): string {
	const merged = MERGED_ROWS.exec(action);
	if (merged) return t("settings:data.actions.merged", { count: Number(merged[1]) });
	return serverText(`settings:data.actions.${action.split(" (")[0]}`, action);
}

interface ItemListProps {
	label: string;
	items: ImportedItem[];
	/** Says what was done with each item, when the label does not. */
	showAction?: boolean;
}

function ItemList({ label, items, showAction }: ItemListProps): VNode | null {
	if (items.length === 0) return null;
	return (
		<Disclosure label={label}>
			<ul className="m-0 max-h-60 list-disc overflow-y-auto pl-4 text-xs">
				{items.map((item) => (
					<li key={`${item.category}-${item.path}`}>
						<span className="font-code">{item.path}</span>{" "}
						<span className="text-ink-muted">
							{serverText(`settings:data.categories.${item.category}`, item.category)}
							{showAction ? ` · ${actionText(item.action)}` : null}
						</span>
					</li>
				))}
			</ul>
		</Disclosure>
	);
}

function ImportResult({ result }: { result: ImportPreview }): VNode {
	const { imported, skipped, warnings } = result;
	return (
		<>
			<Notice tone="ok" title={t("settings:data.complete")}>
				{t("settings:data.summary", { imported: imported.length, skipped: skipped.length })}
				<ItemList label={t("settings:data.importedCount", { count: imported.length })} items={imported} showAction />
				<ItemList label={t("settings:data.skippedCount", { count: skipped.length })} items={skipped} showAction />
			</Notice>
			<Warnings warnings={warnings} />
		</>
	);
}
