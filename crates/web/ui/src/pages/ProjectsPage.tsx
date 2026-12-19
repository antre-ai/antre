// ── Projects page (Preact + Signals) ──────────────────────────

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { KeepFocus } from "../components/KeepFocus";
import { RichText } from "../components/RichText";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Actions, PageHeader } from "../components/ui/Card";
import { Checkbox } from "../components/ui/Checkbox";
import { IconButton } from "../components/ui/IconButton";
import { TextField } from "../components/ui/Input";
import { List, ListRow } from "../components/ui/List";
import { Page } from "../components/ui/Page";
import { PathText } from "../components/ui/PathText";
import { EmptyState } from "../components/ui/States";
import { TextAreaField } from "../components/ui/Textarea";
import { confirmAction } from "../confirm";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { fetchProjects } from "../projects";
import { registerPage } from "../router";
import { routes } from "../routes";
import { projects as projectsSig } from "../stores/project-store";
import type { ProjectInfo } from "../types";

interface Project extends ProjectInfo {
	label: string;
	directory: string;
	system_prompt?: string | null;
	setup_command?: string | null;
	teardown_command?: string | null;
	branch_prefix?: string | null;
	auto_worktree?: boolean;
	sandbox_image?: string | null;
	detected?: boolean;
	code_index_enabled?: boolean;
	created_at?: number;
	updated_at?: number;
}

interface CachedImage {
	tag: string;
}

interface AddProjectFormProps {
	onAdd: (dir: string) => Promise<void>;
}

interface ProjectEditFormProps {
	project: Project;
	onClose: () => void;
}

interface ProjectRowProps {
	project: Project;
}

const completions = signal<string[]>([]);
const editingProject = signal<string | null>(null);
const detecting = signal(false);
const clearing = signal(false);
let _projectsContainer: HTMLElement | null = null;

const COMPLETE_AFTER_MS = 200;

function AddProjectForm({ onAdd }: AddProjectFormProps): VNode {
	const [path, setPath] = useState("");

	useEffect(() => {
		if (path.length < 2) {
			completions.value = [];
			return;
		}
		let stale = false;
		const timer = setTimeout(() => {
			sendRpc<string[]>("projects.complete_path", { partial: path }).then((res) => {
				if (!stale) completions.value = (res?.ok && res.payload) || [];
			});
		}, COMPLETE_AFTER_MS);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	}, [path]);

	function onSubmit(event: Event): void {
		event.preventDefault();
		const directory = path.trim();
		if (directory) onAdd(directory).then(() => setPath(""));
	}

	return (
		<form className="flex max-w-160 items-end gap-2" onSubmit={onSubmit}>
			<TextField
				className="flex-1"
				label={t("projects:pathInput.directory")}
				mono
				placeholder={t("projects:pathInput.placeholder")}
				value={path}
				suggestions={completions.value}
				// A picked folder gets its slash, so that the list goes on with what is inside.
				onInput={(value, event) => setPath(event.inputType === "insertReplacementText" ? `${value}/` : value)}
			/>
			<Button type="submit" variant="primary">
				{t("common:actions.add")}
			</Button>
		</form>
	);
}

const cachedImages = signal<CachedImage[]>([]);

function fetchCachedImages(): void {
	fetch("/api/images/cached")
		.then((r) => (r.ok ? r.json() : { images: [] }))
		.then((data: { images?: CachedImage[] }) => {
			cachedImages.value = data.images || [];
		})
		.catch(() => {
			cachedImages.value = [];
		});
}

function ProjectEditForm({ project, onClose }: ProjectEditFormProps): VNode {
	const [draft, setDraft] = useState(project);
	const change = (changed: Partial<Project>): void => setDraft({ ...draft, ...changed });

	useEffect(() => {
		fetchCachedImages();
	}, []);

	function onSave(event: Event): void {
		event.preventDefault();
		const updated: Project = {
			...project,
			label: draft.label.trim() || project.label,
			directory: draft.directory.trim() || project.directory,
			system_prompt: draft.system_prompt?.trim() || null,
			setup_command: draft.setup_command?.trim() || null,
			teardown_command: draft.teardown_command?.trim() || null,
			branch_prefix: draft.branch_prefix?.trim() || null,
			auto_worktree: !!draft.auto_worktree,
			code_index_enabled: draft.code_index_enabled !== false,
			sandbox_image: draft.sandbox_image?.trim() || null,
			updated_at: Date.now(),
		};
		sendRpc("projects.upsert", updated).then(() => {
			onClose();
			fetchProjects();
		});
	}

	return (
		<form className="flex flex-col gap-4 pt-2" onSubmit={onSave}>
			<TextField
				label={t("projects:editForm.label")}
				placeholder={t("projects:editForm.labelPlaceholder")}
				value={draft.label}
				onInput={(label) => change({ label })}
			/>
			<TextField
				label={t("projects:editForm.directory")}
				mono
				placeholder={t("projects:editForm.directoryPlaceholder")}
				value={draft.directory}
				onInput={(directory) => change({ directory })}
			/>
			<TextAreaField
				label={t("projects:editForm.systemPrompt")}
				placeholder={t("projects:editForm.systemPromptPlaceholder")}
				value={draft.system_prompt ?? ""}
				onInput={(system_prompt) => change({ system_prompt })}
			/>
			<TextField
				label={t("projects:editForm.setupCommand")}
				mono
				placeholder={t("projects:editForm.setupCommandPlaceholder")}
				value={draft.setup_command ?? ""}
				onInput={(setup_command) => change({ setup_command })}
			/>
			<TextField
				label={t("projects:editForm.teardownCommand")}
				mono
				placeholder={t("projects:editForm.teardownCommandPlaceholder")}
				value={draft.teardown_command ?? ""}
				onInput={(teardown_command) => change({ teardown_command })}
			/>
			<TextField
				label={t("projects:editForm.branchPrefix")}
				mono
				placeholder={t("projects:editForm.branchPrefixPlaceholder")}
				value={draft.branch_prefix ?? ""}
				onInput={(branch_prefix) => change({ branch_prefix })}
			/>
			<TextField
				label={t("projects:editForm.sandboxImage")}
				mono
				placeholder={t("projects:editForm.sandboxImagePlaceholder")}
				value={draft.sandbox_image ?? ""}
				suggestions={cachedImages.value.map((image) => image.tag)}
				onInput={(sandbox_image) => change({ sandbox_image })}
			/>
			<Checkbox
				label={t("projects:editForm.autoWorktree")}
				checked={!!draft.auto_worktree}
				onChange={(auto_worktree) => change({ auto_worktree })}
			/>
			<Checkbox
				label={t("projects:editForm.codeIndex")}
				checked={draft.code_index_enabled !== false}
				onChange={(code_index_enabled) => change({ code_index_enabled })}
			/>
			<Actions>
				<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
				<Button type="submit" variant="primary">
					{t("common:actions.save")}
				</Button>
			</Actions>
		</form>
	);
}

function ProjectBadges({ project }: ProjectRowProps): VNode {
	const marks = [
		project.detected && t("projects:badges.auto"),
		project.auto_worktree && t("projects:badges.worktree"),
		project.setup_command && t("projects:badges.setup"),
		project.teardown_command && t("projects:badges.teardown"),
		project.branch_prefix && `${project.branch_prefix}/*`,
	].filter((mark): mark is string => !!mark);
	return (
		<>
			{marks.map((mark) => (
				<Badge key={mark} size="sm">
					{mark}
				</Badge>
			))}
			{project.sandbox_image ? (
				<Badge size="sm" title={project.sandbox_image}>
					{t("projects:badges.image")}
				</Badge>
			) : null}
			{project.code_index_enabled === false ? null : (
				<Badge size="sm" tone="info">
					{t("projects:badges.indexed")}
				</Badge>
			)}
		</>
	);
}

function ProjectRow({ project }: ProjectRowProps): VNode {
	const editButton = useRef<HTMLButtonElement>(null);
	const editing = editingProject.value === project.id;

	function closeForm(): void {
		editButton.current?.focus();
		editingProject.value = null;
	}

	function onDelete(): void {
		sendRpc("projects.delete", { id: project.id }).then(() => fetchProjects());
	}

	return (
		<ListRow
			title={project.label || project.id}
			badges={<ProjectBadges project={project} />}
			meta={
				<>
					<PathText className="font-code" path={project.directory} />
					{project.system_prompt ? (
						<div className="truncate">
							{t("projects:card.systemPromptPrefix")}
							{project.system_prompt}
						</div>
					) : null}
				</>
			}
			actions={
				<>
					<IconButton
						ref={editButton}
						icon="edit"
						label={t("projects:card.editProject")}
						expanded={editing}
						onClick={() => {
							editingProject.value = editing ? null : project.id;
						}}
					/>
					<IconButton icon="trash" tone="danger" label={t("projects:card.removeProject")} onClick={onDelete} />
				</>
			}
		>
			{editing ? <ProjectEditForm project={project} onClose={closeForm} /> : null}
		</ListRow>
	);
}

function ProjectsPageComponent(): VNode {
	useEffect(() => {
		fetchProjects();
	}, []);

	function onAdd(dir: string): Promise<void> {
		return sendRpc("projects.detect", { directories: [dir] }).then((res) => {
			if (res?.ok) {
				const detected = (res.payload as Project[]) || [];
				if (detected.length === 0) {
					const slug = dir.split("/").filter(Boolean).pop() || "project";
					const now = Date.now();
					return sendRpc("projects.upsert", {
						id: slug.toLowerCase().replace(/[^a-z0-9-]/g, "-"),
						label: slug,
						directory: dir,
						auto_worktree: false,
						detected: false,
						created_at: now,
						updated_at: now,
					}).then(() => fetchProjects()) as Promise<void>;
				}
				fetchProjects();
			}
		});
	}

	function onDetect(): void {
		detecting.value = true;
		sendRpc("projects.detect", { directories: [] }).then(() => {
			detecting.value = false;
			fetchProjects();
		});
	}

	function onClearAll(): void {
		if (clearing.value) return;
		confirmAction({
			title: t("projects:confirmClearAll"),
			text: t("projects:confirmClearAllText"),
			confirmLabel: t("projects:confirmClearAllButton"),
			tone: "danger",
		}).then((yes) => {
			if (!yes) return;
			const ids = projectsSig.value.map((p) => p.id);
			if (ids.length === 0) return;
			clearing.value = true;
			let chain = Promise.resolve();
			for (const id of ids) {
				chain = chain.then(() => {
					sendRpc("projects.delete", { id: id });
				});
			}
			chain
				.then(() => fetchProjects())
				.finally(() => {
					clearing.value = false;
				});
		});
	}

	const list = projectsSig.value as Project[];
	const clearDisabled = detecting.value || list.length === 0;

	return (
		<div className="min-h-0 flex-1 overflow-y-auto">
			<Page>
				<PageHeader
					title={t("projects:title")}
					subtitle={t("projects:description")}
					actions={
						<>
							<Button
								variant="danger"
								busy={clearing.value}
								disabled={clearDisabled}
								title={t("projects:clearAllTooltip")}
								onClick={onClearAll}
							>
								{clearing.value ? t("projects:clearing") : t("projects:clearAll")}
							</Button>
							<Button busy={detecting.value} title={t("projects:autoDetectTooltip")} onClick={onDetect}>
								{detecting.value ? t("projects:detecting") : t("projects:autoDetect")}
							</Button>
						</>
					}
				/>
				<div className="flex max-w-160 flex-col gap-2 text-xs text-ink-muted">
					<p>
						<RichText text={t("projects:autoDetectHint")} />
					</p>
					<p>{t("projects:clearAllHint")}</p>
				</div>
				<AddProjectForm onAdd={onAdd} />
				<KeepFocus>
					{list.length === 0 ? (
						<EmptyState icon="folder" title={t("projects:noProjectsConfigured")} />
					) : (
						<List label={t("projects:title")}>
							{list.map((project) => (
								<ProjectRow key={project.id} project={project} />
							))}
						</List>
					)}
				</KeepFocus>
			</Page>
		</div>
	);
}

export function initProjects(container: HTMLElement): void {
	_projectsContainer = container;
	editingProject.value = null;
	completions.value = [];
	detecting.value = false;
	clearing.value = false;
	render(<ProjectsPageComponent />, container);
}

export function teardownProjects(): void {
	if (_projectsContainer) render(null, _projectsContainer);
	_projectsContainer = null;
}

registerPage(routes.projects!, initProjects, teardownProjects);
