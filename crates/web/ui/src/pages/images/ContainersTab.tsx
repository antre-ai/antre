import type { VNode } from "preact";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { RetryNotice } from "../../components/ui/Failures";
import { useFormErrors } from "../../components/ui/form-errors";
import { IconButton } from "../../components/ui/IconButton";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { MenuButton, type MenuItem, type MenuSpec } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { TextAreaField } from "../../components/ui/Textarea";
import { tipAttributes } from "../../components/ui/Tooltip";
import { confirmAction } from "../../confirm";
import { formatBytes, formatDateTime, formatNumber } from "../../format";
import { t } from "../../i18n";
import {
	backendsFailure,
	blockedWithoutRuntime,
	buildBase,
	buildImage,
	building,
	buildName,
	buildOutcome,
	buildPackages,
	buildWarning,
	type CachedImage,
	type ContainerInfo,
	cleanAllContainers,
	cleaningAll,
	containerError,
	containerListError,
	containers,
	currentSandbox,
	deleteAllImages,
	deleteImage,
	diskUsage,
	fetchAvailableBackends,
	fetchContainers,
	fetchDiskUsage,
	fetchImages,
	imageError,
	imageListError,
	images,
	loading,
	loadingContainers,
	pruning,
	removeContainer,
	restartDaemon,
	restartEffect,
	restarting,
	stopContainer,
} from "./state";

const MEBIBYTE = 1024 * 1024;

const ENGINE_NAMES: Record<string, string> = {
	"apple-container": "Apple Container",
	docker: "Docker",
	podman: "Podman",
};

const KNOWN_STATES = ["running", "stopped", "exited"];

/** Truncate long hash suffixes: "repo:abcdef...uvwxyz" */
function truncateHash(str: string): string {
	const idx = str.lastIndexOf(":");
	if (idx !== -1) {
		const suffix = str.slice(idx + 1);
		if (suffix.length > 12) {
			return `${str.slice(0, idx + 1) + suffix.slice(0, 6)}\u2026${suffix.slice(-6)}`;
		}
	}
	if (str.length > 24 && str.indexOf(":") === -1) {
		return `${str.slice(0, 6)}\u2026${str.slice(-6)}`;
	}
	return str;
}

function truncateContainerName(name: string): string {
	const match = name.match(/^(.*-)([0-9a-f]{16,})$/i);
	return match ? `${match[1]}\u2026${match[2].slice(-6)}` : truncateHash(name);
}

const SIZE_UNITS = ["b", "kb", "mb", "gb", "tb"];

/**
 * The size of an image as its engine writes it, "764 MB" or "1.2GB", in the language of the page. The figure stays the
 * one of the engine, whether it counts by 1,000 as Docker or by 1,024 as the server does for Apple Container.
 */
function localSize(size: string): string {
	const [, amount, unit] = size.match(/^([\d.]+)\s*([kmgt]?b)$/i) ?? [];
	return unit ? formatBytes(Number(amount) * 1024 ** SIZE_UNITS.indexOf(unit.toLowerCase())) : size;
}

async function askToDeleteContainer(container: ContainerInfo): Promise<void> {
	const { name, state } = container;
	const yes = await confirmAction({
		title: t("images:confirmDeleteContainer", { name: truncateContainerName(name) }),
		text: state === "running" ? t("images:confirmDeleteRunning") : t("images:confirmDeleteStopped"),
		confirmLabel: t("images:deleteContainer"),
		tone: "danger",
	});
	if (yes) removeContainer(container);
}

async function askToDeleteAllContainers(): Promise<void> {
	const yes = await confirmAction({
		title: t("images:confirmCleanAll"),
		text: t("images:confirmCleanAllText"),
		confirmLabel: t("images:cleanAll"),
		tone: "danger",
	});
	if (yes) cleanAllContainers();
}

async function askToRestart(restarts: boolean): Promise<void> {
	const yes = await confirmAction({
		title: restarts ? t("images:confirmRestart") : t("images:confirmCleanStopped"),
		text: restarts ? t("images:confirmRestartText") : t("images:confirmCleanStoppedText"),
		confirmLabel: restarts ? t("images:restartDaemon") : t("images:cleanStopped"),
		tone: "danger",
	});
	if (yes) restartDaemon();
}

/** Not offered before its effect is known: the question must say what will be lost. */
function restartItem(): MenuItem {
	const effect = restartEffect();
	if (!effect) {
		return {
			id: "restart",
			label: t("images:restartDaemon"),
			disabledReason: t(backendsFailure.value ? "images:backendsFailed" : "images:loadingBackends"),
			icon: "refresh",
		};
	}
	const restarts = effect === "restart";
	return {
		id: "restart",
		label: restarts ? t("images:restartDaemon") : t("images:cleanStopped"),
		icon: restarts ? "refresh" : "eraser",
		onSelect: () => askToRestart(restarts),
	};
}

function containersMenu(): MenuSpec {
	return {
		label: t("images:containersMenu"),
		items: [
			restartItem(),
			{
				id: "delete-all",
				label: t("images:cleanAll"),
				icon: "trash",
				danger: true,
				disabled: containers.value.length === 0,
				onSelect: () => askToDeleteAllContainers(),
			},
		],
	};
}

function ContainerRow({ container }: { container: ContainerInfo }): VNode {
	const running = container.state === "running";
	const state = KNOWN_STATES.includes(container.state) ? container.state : "unknown";
	const blocked = blockedWithoutRuntime();
	return (
		<ListRow
			leading="box"
			title={
				<span className="font-code" {...tipAttributes(container.name)}>
					{truncateContainerName(container.name)}
				</span>
			}
			badges={
				<Badge size="sm" dot tone={running ? "ok" : "neutral"}>
					{t(`images:containerState.${state}`)}
				</Badge>
			}
			meta={
				<div className="flex flex-wrap gap-x-3 gap-y-1">
					<span>{ENGINE_NAMES[container.backend] ?? container.backend}</span>
					<span className="font-code" {...tipAttributes(container.image)}>
						{truncateHash(container.image)}
					</span>
					{container.cpus ? <span>{formatNumber(container.cpus)} CPU</span> : null}
					{container.memory_mb ? <span>{formatBytes(container.memory_mb * MEBIBYTE)}</span> : null}
				</div>
			}
			nameActions
			actions={
				<>
					{running ? (
						<Button
							size="sm"
							icon="stop"
							title={t("images:stopContainer")}
							disabledReason={blocked}
							onClick={() => stopContainer(container)}
						>
							{t("common:actions.stop")}
						</Button>
					) : null}
					<IconButton
						icon="trash"
						tone="danger"
						label={t("common:actions.delete")}
						title={t("images:deleteContainer")}
						disabledReason={blocked}
						onClick={() => askToDeleteContainer(container)}
					/>
				</>
			}
		/>
	);
}

interface ListFailureProps {
	text: string;
	busy: boolean;
	onRetry: () => void;
}

/** In place of a list that could not be read, which is not an empty one. */
function ListFailure({ text, busy, onRetry }: ListFailureProps): VNode {
	return (
		<RetryNotice retrying={busy} onRetry={onRetry}>
			{text}
		</RetryNotice>
	);
}

function refreshContainers(): void {
	fetchContainers();
	fetchDiskUsage();
	if (backendsFailure.value) fetchAvailableBackends();
}

function Containers(): VNode {
	const usage = diskUsage.value;
	const list = containers.value;
	const blocked = blockedWithoutRuntime();
	return (
		<Section
			title={t("images:runningContainers")}
			hint={
				usage?.containers_total
					? t("images:diskContainers", {
							count: usage.containers_total,
							active: usage.containers_active,
							size: formatBytes(usage.containers_size_bytes),
							reclaimable: formatBytes(usage.containers_reclaimable_bytes),
						})
					: undefined
			}
			actions={
				<>
					<IconButton
						icon="refresh"
						label={t("images:refresh")}
						busy={loadingContainers.value}
						disabledReason={blocked}
						onClick={refreshContainers}
					/>
					{blocked ? null : <MenuButton label={t("images:containersMenu")} getMenu={containersMenu} />}
				</>
			}
		>
			{restarting.value ? (
				<Loading label={t(restartEffect() === "clean" ? "images:cleaning" : "images:restarting")} />
			) : null}
			{cleaningAll.value ? <Loading label={t("images:cleaning")} /> : null}
			{containerError.value ? <Notice tone="error">{containerError.value}</Notice> : null}
			{list.length > 0 ? (
				<List label={t("images:runningContainers")}>
					{list.map((container) => (
						<ContainerRow key={`${container.backend}/${container.name}`} container={container} />
					))}
				</List>
			) : containerListError.value ? (
				<ListFailure text={containerListError.value} busy={loadingContainers.value} onRetry={refreshContainers} />
			) : loadingContainers.value ? (
				<Loading />
			) : (
				<EmptyState icon="box" title={t("images:noContainers")}>
					{t("images:noContainersHint")}
				</EmptyState>
			)}
		</Section>
	);
}

async function askToDeleteImage(tag: string): Promise<void> {
	const yes = await confirmAction({
		title: t("images:confirmDeleteImage", { name: truncateHash(tag) }),
		text: t("images:confirmDeleteImageText"),
		confirmLabel: t("images:deleteImage"),
		tone: "danger",
	});
	if (yes) deleteImage(tag);
}

async function askToDeleteAllImages(): Promise<void> {
	const yes = await confirmAction({
		title: t("images:confirmPruneAll"),
		text: t("images:confirmPruneAllText"),
		confirmLabel: t("images:pruneAll"),
		tone: "danger",
	});
	if (yes) deleteAllImages();
}

function imagesMenu(): MenuSpec {
	return {
		label: t("images:imagesMenu"),
		items: [
			{
				id: "delete-all",
				label: t("images:pruneAll"),
				icon: "trash",
				danger: true,
				onSelect: () => askToDeleteAllImages(),
			},
		],
	};
}

function ImageRow({ image }: { image: CachedImage }): VNode {
	const kind = image.kind === "sandbox" || image.kind === "browser" ? image.kind : "tool";
	return (
		<ListRow
			leading="layers"
			title={
				<span className="font-code" {...tipAttributes(image.tag)}>
					{truncateHash(image.tag)}
				</span>
			}
			badges={
				<Badge size="sm" tone={kind === "tool" ? "neutral" : "accent"}>
					{t(`images:imageKind.${kind}`)}
				</Badge>
			}
			meta={
				<div className="flex flex-wrap gap-x-3 gap-y-1">
					<span>{localSize(image.size)}</span>
					<span>{formatDateTime(image.created) || image.created}</span>
				</div>
			}
			nameActions
			actions={
				<IconButton
					icon="trash"
					tone="danger"
					label={t("images:deleteImage")}
					disabledReason={blockedWithoutRuntime()}
					onClick={() => askToDeleteImage(image.tag)}
				/>
			}
		/>
	);
}

function CachedImages(): VNode {
	const usage = diskUsage.value;
	const list = images.value;
	return (
		<Section
			title={t("images:cachedImages")}
			hint={
				usage?.images_total
					? t("images:diskImages", {
							count: usage.images_total,
							active: usage.images_active,
							size: formatBytes(usage.images_size_bytes),
						})
					: undefined
			}
			actions={
				list.length > 0 && !blockedWithoutRuntime() ? (
					<MenuButton label={t("images:imagesMenu")} getMenu={imagesMenu} />
				) : null
			}
		>
			{pruning.value ? <Loading label={t("images:pruning")} /> : null}
			{imageError.value ? <Notice tone="error">{imageError.value}</Notice> : null}
			{list.length > 0 ? (
				<List label={t("images:cachedImages")}>
					{list.map((image) => (
						<ImageRow key={image.tag} image={image} />
					))}
				</List>
			) : imageListError.value ? (
				<ListFailure text={imageListError.value} busy={loading.value} onRetry={fetchImages} />
			) : loading.value ? (
				<Loading />
			) : (
				<EmptyState icon="layers" title={t("images:noCachedImages")}>
					{t("images:noCachedImagesHint")}
				</EmptyState>
			)}
		</Section>
	);
}

function BuildResult(): VNode | null {
	const outcome = buildOutcome.value;
	if (!outcome) return null;
	if (outcome.tone === "busy") return <Loading label={outcome.text} />;
	if (outcome.tone === "ok") return <Notice tone="ok">{outcome.text}</Notice>;
	// A failed build may come back with the whole output of the engine.
	return outcome.text.includes("\n") ? (
		<Notice tone="error" title={t("common:errors.buildImageFailed")}>
			<CodeBlock wrap className="mt-2 max-h-96" label={t("images:build.output")} text={outcome.text} />
		</Notice>
	) : (
		<Notice tone="error">{outcome.text}</Notice>
	);
}

function BuildImage(): VNode {
	const blocked = blockedWithoutRuntime();
	const errors = useFormErrors();
	return (
		<Section title={t("images:build.title")}>
			{currentSandbox()?.backend === "apple-container" ? (
				<Notice tone="neutral">{t("images:appleContainerShort")}</Notice>
			) : null}
			<form
				noValidate
				className="flex max-w-160 flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					const complete = errors.accept({
						name: buildName.value.trim() ? null : t("images:build.nameRequired"),
						packages: buildPackages.value.trim() ? null : t("images:build.noPackages"),
					});
					if (complete) buildImage();
				}}
			>
				<TextField
					{...errors.field("name")}
					mono
					required
					label={t("images:build.imageNameLabel")}
					placeholder="my-tools"
					value={buildName.value}
					onInput={(value) => {
						buildName.value = value;
					}}
				/>
				<TextField
					mono
					label={t("images:build.baseImageLabel")}
					placeholder="ubuntu:25.10"
					value={buildBase.value}
					onInput={(value) => {
						buildBase.value = value;
					}}
				/>
				<TextAreaField
					{...errors.field("packages")}
					mono
					required
					label={t("images:build.packagesLabel")}
					placeholder="ffmpeg python3-pip curl"
					value={buildPackages.value}
					onInput={(value) => {
						buildPackages.value = value;
					}}
				/>
				<Actions>
					<Button type="submit" variant="primary" busy={building.value} disabledReason={blocked}>
						{building.value ? t("images:build.building") : t("images:build.buildButton")}
					</Button>
				</Actions>
				{buildWarning.value ? <Notice tone="warn">{buildWarning.value}</Notice> : null}
				<BuildResult />
			</form>
		</Section>
	);
}

export function ContainersTab(): VNode {
	return (
		<>
			<Containers />
			<CachedImages />
			<BuildImage />
		</>
	);
}
