// ── Antre data import/export section ─────────────────────────

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { CheckboxField, Loading, SectionHeading, StatusMessage, SubHeading } from "../../components/forms";
import { t } from "../../i18n";
import { rerender } from "./_shared";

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

export function AntreDataSection(): VNode {
	return (
		<div className="flex flex-col gap-6">
			<ExportSection />
			<hr className="border-gray-700" />
			<ImportDataSection />
		</div>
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
		<div className="flex flex-col gap-3">
			<SectionHeading title={t("skills:export")} />
			<p className="text-sm text-gray-400">{t("settings:data.exportHint")}</p>
			<div className="flex flex-col gap-2">
				<CheckboxField
					label={t("settings:data.includeKeys")}
					checked={includeKeys}
					onChange={(checked) => {
						setIncludeKeys(checked);
						rerender();
					}}
				/>
				<CheckboxField
					label={t("settings:data.includeMedia")}
					checked={includeMedia}
					onChange={(checked) => {
						setIncludeMedia(checked);
						rerender();
					}}
				/>
				<CheckboxField
					label={t("settings:data.includeFiles")}
					checked={includeFiles}
					onChange={(checked) => {
						setIncludeFiles(checked);
						rerender();
					}}
				/>
				<p className="text-xs text-gray-500">{t("settings:data.filesHint")}</p>
			</div>
			<div>
				<button type="button" className="provider-btn" disabled={exporting} onClick={doExport}>
					{exporting ? t("skills:exporting") : t("settings:data.download")}
				</button>
			</div>
			<StatusMessage error={error} />
		</div>
	);
}

// ── Import ───────────────────────────────────────────────────

function ImportDataSection(): VNode {
	const [conflict, setConflict] = useState<"skip" | "overwrite">("skip");
	const [uploading, setUploading] = useState(false);
	const [applying, setApplying] = useState(false);
	const [preview, setPreview] = useState<ImportPreview | null>(null);
	const [result, setResult] = useState<ImportPreview | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [selectedFile, setSelectedFile] = useState<File | null>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const previewController = useRef<AbortController | null>(null);
	const previewGeneration = useRef(0);
	const previewedFile = useRef<File | null>(null);
	const previewedConflict = useRef<"skip" | "overwrite" | null>(null);

	useEffect(() => () => previewController.current?.abort(), []);

	function onFileSelect(file: File | null): void {
		previewController.current?.abort();
		previewGeneration.current += 1;
		previewedFile.current = null;
		previewedConflict.current = null;
		setSelectedFile(file);
		setPreview(null);
		setResult(null);
		setError(null);
		if (file) {
			doPreview(file, conflict);
		}
		rerender();
	}

	function doPreview(file: File, strategy: "skip" | "overwrite"): void {
		previewController.current?.abort();
		const controller = new AbortController();
		previewController.current = controller;
		const generation = previewGeneration.current + 1;
		previewGeneration.current = generation;
		previewedFile.current = null;
		previewedConflict.current = null;
		setPreview(null);
		setUploading(true);
		setError(null);
		fetch(`/api/data/import/preview?conflict=${strategy}`, {
			method: "POST",
			headers: { "Content-Type": "application/gzip" },
			body: file,
			signal: controller.signal,
		})
			.then((res) => res.json())
			.then((data: ImportPreview & { ok?: boolean; error?: string }) => {
				if (controller.signal.aborted || previewGeneration.current !== generation) return;
				if (data.ok === false) {
					setError(data.error || t("common:errors.previewFailed"));
				} else {
					setPreview(data);
					previewedFile.current = file;
					previewedConflict.current = strategy;
				}
			})
			.catch((e: Error) => {
				if (e.name !== "AbortError" && previewGeneration.current === generation) setError(e.message);
			})
			.finally(() => {
				if (previewGeneration.current === generation) {
					setUploading(false);
					rerender();
				}
			});
	}

	function doApply(): void {
		if (!selectedFile) return;
		if (previewedFile.current !== selectedFile || previewedConflict.current !== conflict) {
			setError(t("settings:data.previewFirst"));
			return;
		}
		setApplying(true);
		setError(null);
		fetch(`/api/data/import?conflict=${conflict}`, {
			method: "POST",
			headers: { "Content-Type": "application/gzip" },
			body: selectedFile,
		})
			.then((res) => res.json())
			.then((data: ImportPreview & { ok?: boolean; error?: string }) => {
				if (data.ok === false) {
					setError(data.error || t("common:errors.importFailed"));
				} else {
					setResult(data);
					setPreview(null);
				}
			})
			.catch((e: Error) => setError(e.message))
			.finally(() => {
				setApplying(false);
				rerender();
			});
	}

	return (
		<div className="flex flex-col gap-3">
			<SectionHeading title={t("settings:data.importTitle")} />
			<p className="text-sm text-gray-400">{t("settings:data.importHint")}</p>

			{/* Conflict strategy */}
			<div className="flex flex-col gap-1">
				<SubHeading title={t("settings:data.onConflict")} />
				<div className="flex gap-4 text-sm">
					<label className="flex items-center gap-1.5 cursor-pointer">
						<input
							type="radio"
							name="conflict"
							checked={conflict === "skip"}
							onChange={() => {
								setConflict("skip");
								setPreview(null);
								if (selectedFile) doPreview(selectedFile, "skip");
								rerender();
							}}
						/>
						{t("settings:data.skipExisting")}
					</label>
					<label className="flex items-center gap-1.5 cursor-pointer">
						<input
							type="radio"
							name="conflict"
							checked={conflict === "overwrite"}
							onChange={() => {
								setConflict("overwrite");
								setPreview(null);
								if (selectedFile) doPreview(selectedFile, "overwrite");
								rerender();
							}}
						/>
						{t("settings:data.overwrite")}
					</label>
				</div>
			</div>

			{/* File picker */}
			<button
				type="button"
				className="border-2 border-dashed border-gray-600 rounded-lg p-6 text-center cursor-pointer hover:border-gray-400 transition-colors w-full bg-transparent"
				onClick={() => fileRef.current?.click()}
				onDragOver={(e) => e.preventDefault()}
				onDrop={(e) => {
					e.preventDefault();
					const file = e.dataTransfer?.files[0];
					if (file) onFileSelect(file);
				}}
			>
				<input
					ref={fileRef}
					type="file"
					accept=".tar.gz,.tgz"
					className="hidden"
					onChange={(e) => {
						const file = (e.target as HTMLInputElement).files?.[0] || null;
						onFileSelect(file);
					}}
				/>
				{selectedFile ? (
					<span className="text-sm">
						{t("settings:data.selected")} <strong>{selectedFile.name}</strong>{" "}
						{t("settings:data.sizeMb", { size: (selectedFile.size / 1024 / 1024).toFixed(1) })}
					</span>
				) : (
					<span className="text-sm text-gray-400">{t("settings:data.dropHint")}</span>
				)}
			</button>

			{uploading ? <Loading /> : null}
			<StatusMessage error={error} />

			{/* Preview */}
			{preview ? <PreviewTable preview={preview} onApply={doApply} applying={applying} /> : null}

			{/* Result */}
			{result ? <ResultTable result={result} /> : null}
		</div>
	);
}

// ── Preview table ────────────────────────────────────────────

interface PreviewTableProps {
	preview: ImportPreview;
	onApply: () => void;
	applying: boolean;
}

function PreviewTable({ preview, onApply, applying }: PreviewTableProps): VNode {
	const inv = preview.manifest.inventory;
	const filesSkipped = preview.skipped.filter(
		(item) => item.category === "files" && item.action === "would skip (exists)",
	).length;
	const filesOverwritten = preview.skipped.filter(
		(item) => item.category === "files" && item.action === "would overwrite",
	).length;
	const collisionSummary = [
		filesSkipped > 0 ? `${filesSkipped} will be skipped` : null,
		filesOverwritten > 0 ? `${filesOverwritten} will be overwritten` : null,
	]
		.filter((value): value is string => value !== null)
		.join(", ");
	return (
		<div className="flex flex-col gap-3 p-3 bg-gray-800 rounded-lg">
			<SubHeading title={t("settings:data.preview")} />
			<p className="text-xs text-gray-400">
				Antre {preview.manifest.antre_version} — {preview.manifest.created_at}
			</p>
			<table className="text-sm w-full">
				<tbody>
					<Row label={t("settings:data.configFiles")} value={inv.config_files.length} />
					<Row label={t("settings:data.workspaceFiles")} value={inv.workspace_files.length} />
					<Row label="antre.db" value={inv.has_antre_db ? t("common:status.yes") : "No"} />
					<Row label="memory.db" value={inv.has_memory_db ? t("common:status.yes") : "No"} />
					<Row
						label={t("settings:data.sessions")}
						value={inv.session_files.filter((f) => f.endsWith(".jsonl")).length}
					/>
					<Row label={t("settings:data.mediaFiles")} value={inv.media_files.length} />
					<Row
						label={t("settings:data.managedFiles")}
						value={`${inv.managed_files.files.length} files, ${formatBytes(inv.managed_files.total_bytes)}`}
					/>
					{collisionSummary ? <Row label={t("settings:data.collisions")} value={collisionSummary} /> : null}
				</tbody>
			</table>
			{preview.warnings.length > 0 ? (
				<div className="text-xs text-yellow-400">
					{preview.warnings.map((w) => (
						<p key={w}>{w}</p>
					))}
				</div>
			) : null}
			<button type="button" className="provider-btn" disabled={applying} onClick={onApply}>
				{applying ? t("settings:data.importing") : t("settings:data.applyImport")}
			</button>
		</div>
	);
}

// ── Result table ─────────────────────────────────────────────

function ResultTable({ result }: { result: ImportPreview }): VNode {
	return (
		<div className="flex flex-col gap-2 p-3 bg-gray-800 rounded-lg">
			<SubHeading title={t("settings:data.complete")} />
			<StatusMessage
				success={t("settings:data.summary", { imported: result.imported.length, skipped: result.skipped.length })}
			/>
			{result.imported.length > 0 ? (
				<details className="text-xs">
					<summary className="cursor-pointer text-gray-400">
						{t("settings:data.importedCount", { count: result.imported.length })}
					</summary>
					<ul className="mt-1 ml-4 list-disc">
						{result.imported.map((item) => (
							<li key={`${item.category}-${item.path}`}>
								[{item.category}] {item.path} — {item.action}
							</li>
						))}
					</ul>
				</details>
			) : null}
			{result.skipped.length > 0 ? (
				<details className="text-xs">
					<summary className="cursor-pointer text-gray-400">
						{t("settings:data.skippedCount", { count: result.skipped.length })}
					</summary>
					<ul className="mt-1 ml-4 list-disc">
						{result.skipped.map((item) => (
							<li key={`${item.category}-${item.path}`}>
								[{item.category}] {item.path} — {item.action}
							</li>
						))}
					</ul>
				</details>
			) : null}
			{result.warnings.length > 0 ? (
				<div className="text-xs text-yellow-400 mt-1">
					{result.warnings.map((w) => (
						<p key={w}>{w}</p>
					))}
				</div>
			) : null}
		</div>
	);
}

function Row({ label, value }: { label: string; value: string | number }): VNode {
	return (
		<tr>
			<td className="pr-4 text-gray-400 py-0.5">{label}</td>
			<td className="py-0.5">{value}</td>
		</tr>
	);
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}
