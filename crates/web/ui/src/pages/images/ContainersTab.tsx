import type { VNode } from "preact";
import { KeepFocus } from "../../components/KeepFocus";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { IconButton } from "../../components/ui/IconButton";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { TextAreaField } from "../../components/ui/Textarea";
import { formatBytes, formatDateTime, formatNumber } from "../../format";
import { t } from "../../i18n";
import {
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
	containers,
	currentSandbox,
	deleteImage,
	diskUsage,
	fetchContainers,
	fetchDiskUsage,
	images,
	loading,
	loadingContainers,
	pruneAll,
	pruning,
	removeContainer,
	restartDaemon,
	restarting,
	stopContainer,
} from "./state";

const MEBIBYTE = 1024 * 1024;

const ENGINE_NAMES: Record<string, string> = { "apple-container": "Apple Container", docker: "Docker" };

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

function ContainerRow({ container }: { container: ContainerInfo }): VNode {
	const running = container.state === "running";
	const state = KNOWN_STATES.includes(container.state) ? container.state : "unknown";
	const blocked = blockedWithoutRuntime();
	return (
		<ListRow
			leading="box"
			title={
				<span className="font-code" title={container.name}>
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
					<span className="font-code" title={container.image}>
						{truncateHash(container.image)}
					</span>
					{container.cpus ? <span>{formatNumber(container.cpus)} CPU</span> : null}
					{container.memory_mb ? <span>{formatBytes(container.memory_mb * MEBIBYTE)}</span> : null}
				</div>
			}
			actions={
				<>
					{running ? (
						<Button
							size="sm"
							icon="stop"
							title={t("images:stopContainer")}
							disabledReason={blocked}
							onClick={() => stopContainer(container.name)}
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
						onClick={() => removeContainer(container.name)}
					/>
				</>
			}
		/>
	);
}

function RunningContainers(): VNode {
	const usage = diskUsage.value;
	const list = containers.value;
	const blocked = blockedWithoutRuntime();
	return (
		<Section
			title={
				<>
					{t("images:runningContainers")}{" "}
					{list.length > 0 ? <Badge size="sm">{formatNumber(list.length)}</Badge> : null}
				</>
			}
			hint={
				usage
					? t("images:diskContainers", {
							total: usage.containers_total,
							active: usage.containers_active,
							size: formatBytes(usage.containers_size_bytes),
							reclaimable: formatBytes(usage.containers_reclaimable_bytes),
						})
					: undefined
			}
			actions={
				<>
					<Button
						size="sm"
						title={t("images:restartDaemon")}
						busy={restarting.value}
						disabledReason={blocked}
						onClick={restartDaemon}
					>
						{restarting.value ? t("settings:config.restarting") : t("settings:config.restartBtn")}
					</Button>
					<Button
						size="sm"
						icon="refresh"
						busy={loadingContainers.value}
						disabledReason={blocked}
						onClick={() => {
							fetchContainers();
							fetchDiskUsage();
						}}
					>
						{loadingContainers.value ? t("common:status.loading") : t("skills:refresh")}
					</Button>
					{list.length > 0 ? (
						<Button
							size="sm"
							variant="danger"
							title={t("images:cleanAllTitle")}
							busy={cleaningAll.value}
							disabledReason={blocked}
							onClick={cleanAllContainers}
						>
							{cleaningAll.value ? t("images:cleaning") : t("images:cleanAll")}
						</Button>
					) : null}
				</>
			}
		>
			{containerError.value ? <Notice tone="error">{containerError.value}</Notice> : null}
			<KeepFocus>
				{list.length > 0 ? (
					<List label={t("images:runningContainers")}>
						{list.map((container) => (
							<ContainerRow key={container.name} container={container} />
						))}
					</List>
				) : loadingContainers.value ? (
					<Loading />
				) : (
					<EmptyState icon="box" title={t("images:noContainers")} />
				)}
			</KeepFocus>
		</Section>
	);
}

function ImageRow({ image }: { image: CachedImage }): VNode {
	const kind = image.kind === "sandbox" || image.kind === "browser" ? image.kind : "tool";
	return (
		<ListRow
			leading="layers"
			title={
				<span className="font-code" title={image.tag}>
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
					<span>{image.size}</span>
					<span>{formatDateTime(image.created) || image.created}</span>
				</div>
			}
			actions={
				<IconButton
					icon="trash"
					tone="danger"
					label={t("images:deleteImage")}
					disabledReason={blockedWithoutRuntime()}
					onClick={() => deleteImage(image.tag)}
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
				usage
					? t("images:diskImages", {
							total: usage.images_total,
							active: usage.images_active,
							size: formatBytes(usage.images_size_bytes),
						})
					: undefined
			}
			actions={
				<Button size="sm" busy={pruning.value} disabledReason={blockedWithoutRuntime()} onClick={pruneAll}>
					{pruning.value ? t("images:pruning") : t("images:pruneAll")}
				</Button>
			}
		>
			<KeepFocus>
				{list.length > 0 ? (
					<List label={t("images:cachedImages")}>
						{list.map((image) => (
							<ImageRow key={image.tag} image={image} />
						))}
					</List>
				) : loading.value ? (
					<Loading />
				) : (
					<EmptyState icon="layers" title={t("images:noCachedImages")} />
				)}
			</KeepFocus>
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
	const complete = !!(buildName.value.trim() && buildPackages.value.trim());
	return (
		<Section title={t("images:build.title")}>
			<form
				className="flex max-w-160 flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					buildImage();
				}}
			>
				<TextField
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
					mono
					label={t("images:build.packagesLabel")}
					placeholder="ffmpeg python3-pip curl"
					value={buildPackages.value}
					onInput={(value) => {
						buildPackages.value = value;
					}}
				/>
				<Actions>
					<Button
						type="submit"
						variant="primary"
						busy={building.value}
						disabled={!(complete || blocked)}
						disabledReason={blocked}
					>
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
			{currentSandbox()?.backend === "apple-container" ? (
				<Notice tone="neutral">{t("images:appleContainerShort")}</Notice>
			) : null}
			<RunningContainers />
			<CachedImages />
			<BuildImage />
		</>
	);
}
