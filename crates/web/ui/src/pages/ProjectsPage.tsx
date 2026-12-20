// ── Projects page (Preact + Signals) ──────────────────────────

import { signal } from "@preact/signals";
import type { ComponentChildren, VNode } from "preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../components/RichText";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Actions, PageHeader } from "../components/ui/Card";
import { Checkbox } from "../components/ui/Checkbox";
import { Disclosure } from "../components/ui/Disclosure";
import { RetryNotice } from "../components/ui/Failures";
import { useUniqueId } from "../components/ui/hooks";
import { IconButton } from "../components/ui/IconButton";
import { TextField } from "../components/ui/Input";
import { List, ListRow } from "../components/ui/List";
import { MenuButton, type MenuSpec } from "../components/ui/Menu";
import { FormMessage } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { PathText } from "../components/ui/PathText";
import { EmptyState } from "../components/ui/States";
import { TextAreaField } from "../components/ui/Textarea";
import { confirmAction } from "../confirm";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { fetchProjects } from "../projects";
import { reasonOf } from "../refusal";
import { registerMovedPage } from "../router";
import { routes } from "../routes";
import { listFailure, projects as projectsSig } from "../stores/project-store";
import type { ProjectInfo, RpcResponse } from "../types";
import { showToast } from "../ui";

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

interface ProjectEditFormProps {
	project: Project;
	/** The button that the focus goes back to. */
	openerId: string;
	onClose: () => void;
}

interface ProjectRowProps {
	project: Project;
}

const completions = signal<string[]>([]);
const editingProject = signal<string | null>(null);
const detecting = signal(false);
let _projectsContainer: HTMLElement | null = null;

const COMPLETE_AFTER_MS = 200;

/** An id that no other project has: the same one would replace its project. */
function freshId(name: string): string {
	const known = new Set(projectsSig.value.map((project) => project.id));
	const base = name.toLowerCase().replace(/[^a-z0-9-]/g, "-");
	let id = base;
	for (let i = 2; known.has(id); i++) id = `${base}-${i}`;
	return id;
}

/** Adds the folder as the server describes it when it holds a git repository, else with default settings. */
async function addProject(directory: string): Promise<RpcResponse<unknown>> {
	const found = await sendRpc<Project[]>("projects.detect", { directories: [directory] });
	if (!found.ok || found.payload?.length) return found;
	const name = directory.split("/").filter(Boolean).pop() || "project";
	const now = Date.now();
	return sendRpc("projects.upsert", {
		id: freshId(name),
		label: name,
		directory,
		auto_worktree: false,
		detected: false,
		created_at: now,
		updated_at: now,
	});
}

function AddProjectForm(): VNode {
	const [path, setPath] = useState("");
	const [adding, setAdding] = useState(false);
	const [error, setError] = useState<string | null>(null);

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

	async function onSubmit(event: Event): Promise<void> {
		event.preventDefault();
		const directory = path.trim().replace(/(.)\/+$/, "$1");
		if (!directory) return;
		if (projectsSig.value.some((project) => project.directory === directory)) {
			setError(t("projects:alreadyAdded"));
			return;
		}
		setAdding(true);
		const res = await addProject(directory);
		setAdding(false);
		if (res.ok) setPath("");
		else setError(reasonOf(res.error));
		fetchProjects();
	}

	return (
		<form className="flex max-w-160 flex-col gap-2" onSubmit={onSubmit}>
			<div className="flex items-end gap-2">
				<TextField
					className="flex-1"
					label={t("projects:pathInput.directory")}
					mono
					placeholder={t("projects:pathInput.placeholder")}
					value={path}
					suggestions={completions.value}
					// A picked folder gets its slash, so that the list goes on with what is inside.
					onInput={(value, event) => {
						setError(null);
						setPath(event.inputType === "insertReplacementText" ? `${value}/` : value);
					}}
				/>
				<Button type="submit" variant="primary" busy={adding}>
					{t("common:actions.add")}
				</Button>
			</div>
			<FormMessage error={error} />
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

function ProjectEditForm({ project, openerId, onClose }: ProjectEditFormProps): VNode {
	const [draft, setDraft] = useState(project);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const change = (changed: Partial<Project>): void => setDraft({ ...draft, ...changed });

	useEffect(() => {
		fetchCachedImages();
	}, []);

	async function onSave(event: Event): Promise<void> {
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
		setSaving(true);
		const res = await sendRpc("projects.upsert", updated);
		setSaving(false);
		if (!res.ok) {
			setError(reasonOf(res.error));
			return;
		}
		onClose();
		fetchProjects();
	}

	return (
		<form data-opened={openerId} className="flex flex-col gap-4 pt-2" onSubmit={onSave}>
			<FieldPair>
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
			</FieldPair>
			<TextAreaField
				label={t("projects:editForm.systemPrompt")}
				placeholder={t("projects:editForm.systemPromptPlaceholder")}
				value={draft.system_prompt ?? ""}
				onInput={(system_prompt) => change({ system_prompt })}
			/>
			<FieldPair>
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
			</FieldPair>
			<FieldPair>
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
			</FieldPair>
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
				<Button type="submit" variant="primary" busy={saving}>
					{t("common:actions.save")}
				</Button>
				<FormMessage error={error} />
			</Actions>
		</form>
	);
}

/** Two short fields side by side, one above the other on a phone. */
function FieldPair({ children }: { children: ComponentChildren }): VNode {
	return <div className="grid gap-4 md:grid-cols-2">{children}</div>;
}

function ProjectBadges({ project }: ProjectRowProps): VNode {
	const marks = [
		project.detected && t("projects:badges.auto"),
		project.auto_worktree && t("projects:badges.worktree"),
		project.setup_command && t("projects:badges.setup"),
		project.teardown_command && t("projects:badges.teardown"),
		project.branch_prefix && `${project.branch_prefix}/*`,
		project.sandbox_image && t("projects:badges.image", { image: project.sandbox_image }),
		project.code_index_enabled !== false && t("projects:badges.indexed"),
	].filter((mark): mark is string => !!mark);
	return (
		<>
			{marks.map((mark) => (
				<Badge key={mark} size="sm">
					{mark}
				</Badge>
			))}
		</>
	);
}

function ProjectRow({ project }: ProjectRowProps): VNode {
	const editing = editingProject.value === project.id;
	const editButton = useUniqueId();

	async function onDelete(): Promise<void> {
		const yes = await confirmAction({
			title: t("projects:confirmRemove", { name: project.label || project.id }),
			text: t("projects:confirmRemoveText"),
			confirmLabel: t("projects:confirmRemoveButton"),
			tone: "danger",
		});
		if (yes) await removeProjects([project.id]);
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
			nameActions
			actions={
				<>
					<IconButton
						id={editButton}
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
			{editing ? (
				<ProjectEditForm project={project} openerId={editButton} onClose={() => (editingProject.value = null)} />
			) : null}
		</ListRow>
	);
}

async function removeProjects(ids: string[]): Promise<void> {
	const answers = await Promise.all(ids.map((id) => sendRpc("projects.delete", { id })));
	const failure = answers.find((res) => !res.ok);
	if (failure) showToast(t("projects:removeFailed", { error: reasonOf(failure.error) }), "error");
	fetchProjects();
}

async function onRemoveAll(): Promise<void> {
	const { length: count } = projectsSig.value;
	const yes = await confirmAction({
		title: t("projects:confirmClearAll", { count }),
		text: t("projects:confirmClearAllText"),
		confirmLabel: t("projects:clearAll"),
		tone: "danger",
	});
	if (yes) await removeProjects(projectsSig.value.map((project) => project.id));
}

function moreMenu(): MenuSpec {
	return {
		label: t("projects:moreActions"),
		items: [
			{ id: "remove-all", label: t("projects:clearAll"), icon: "trash", danger: true, onSelect: () => onRemoveAll() },
		],
	};
}

async function onDetect(): Promise<void> {
	detecting.value = true;
	const res = await sendRpc<Project[]>("projects.detect", { directories: [] });
	detecting.value = false;
	if (!res.ok) {
		showToast(t("projects:detectFailed", { error: reasonOf(res.error) }), "error");
		return;
	}
	const count = res.payload?.length ?? 0;
	showToast(count ? t("projects:detected", { count }) : t("projects:detectedNone"), count ? "success" : "info");
	fetchProjects();
}

function NotListed({ reason }: { reason: string }): VNode {
	const [retrying, setRetrying] = useState(false);

	async function retry(): Promise<void> {
		setRetrying(true);
		await fetchProjects();
		setRetrying(false);
	}

	return (
		<RetryNotice title={t("projects:loadFailed")} retrying={retrying} onRetry={() => void retry()}>
			{reason}
		</RetryNotice>
	);
}

function ProjectsPageComponent(): VNode {
	useEffect(() => {
		fetchProjects();
	}, []);

	const list = projectsSig.value as Project[];

	return (
		<Page scrolls>
			<PageHeader
				title={t("settings:nav.items.projects")}
				subtitle={t("projects:description")}
				actions={
					<>
						<Button busy={detecting.value} title={t("projects:autoDetectTooltip")} onClick={onDetect}>
							{detecting.value ? t("projects:detecting") : t("projects:autoDetect")}
						</Button>
						{list.length > 0 ? <MenuButton label={t("projects:moreActions")} size="md" getMenu={moreMenu} /> : null}
					</>
				}
			/>
			<AddProjectForm />
			{listFailure.value ? <NotListed reason={listFailure.value} /> : null}
			{list.length > 0 ? (
				<List label={t("settings:nav.items.projects")}>
					{list.map((project) => (
						<ProjectRow key={project.id} project={project} />
					))}
				</List>
			) : listFailure.value ? null : (
				<EmptyState icon="folder" title={t("projects:empty")}>
					{t("projects:emptyHint")}
				</EmptyState>
			)}
			<Disclosure label={t("projects:about")} className="max-w-160 text-sm text-ink-muted">
				<p>{t("projects:context")}</p>
				<p>
					<RichText text={t("projects:autoDetectHint")} />
				</p>
			</Disclosure>
		</Page>
	);
}

export function initProjects(container: HTMLElement): void {
	_projectsContainer = container;
	editingProject.value = null;
	completions.value = [];
	detecting.value = false;
	render(<ProjectsPageComponent />, container);
}

export function teardownProjects(): void {
	if (_projectsContainer) render(null, _projectsContainer);
	_projectsContainer = null;
}

registerMovedPage(routes.projects!, "projects");
