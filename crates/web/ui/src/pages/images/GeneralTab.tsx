import type { VNode } from "preact";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Actions } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { type Choice, ChoiceCards } from "../../components/ui/ChoiceCards";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { RetryNotice } from "../../components/ui/Failures";
import { TextField } from "../../components/ui/Input";
import { KeyValue } from "../../components/ui/KeyValue";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { SaveButton } from "../../components/ui/SaveButton";
import { Loading } from "../../components/ui/States";
import { t } from "../../i18n";
import { backendInstallHint, backendName } from "../../sandbox-backends";
import {
	type AvailableBackendInfo,
	availableBackendsList,
	backendError,
	backendSaved,
	backendSaving,
	backendsFailure,
	backendsLoading,
	blockedWithoutRuntime,
	changeDefaultBackend,
	currentSandbox,
	defaultBackendId,
	defaultImage,
	defaultImageError,
	defaultImageSaved,
	fetchAvailableBackends,
	fetchSharedHomeConfig,
	images,
	saveDefaultImage,
	saveSharedHomeConfig,
	savingDefault,
	sharedHomeConfiguredPath,
	sharedHomeEnabled,
	sharedHomeErr,
	sharedHomeLoading,
	sharedHomeMode,
	sharedHomeMsg,
	sharedHomeNotRead,
	sharedHomePath,
	sharedHomeSaving,
} from "./state";

/** What to install, or what is worth knowing, for the engine in use. */
function recommendation(os: string, backend: string): { tone: "warn" | "info"; text: string } | null {
	if (backend === "none") {
		const texts: Record<string, string> = {
			macos: t("images:recommendation.noRuntimeMacos"),
			linux: t("images:recommendation.noRuntimeLinux"),
		};
		return { tone: "warn", text: texts[os] ?? t("images:recommendation.noRuntimeGeneric") };
	}
	const tips: Record<string, string> = {
		"restricted-host": t("images:recommendation.restrictedHostTip"),
		wasm: t("images:recommendation.wasmTip"),
	};
	const text = os === "linux" && backend === "docker" ? t("images:recommendation.linuxDockerTip") : tips[backend];
	return text ? { tone: "info", text } : null;
}

function InstallNotice({ backend, inUse }: { backend: AvailableBackendInfo; inUse: string }): VNode {
	return (
		<Notice tone="neutral" title={t("images:installBackend", { name: backendName(backend) })}>
			<div className="flex flex-col gap-2">
				<p>
					<RichText text={backendInstallHint(backend)} />
				</p>
				{backend.id === "apple-container" && inUse === "docker" ? (
					<p>{t("images:recommendation.macosDockerTip")}</p>
				) : null}
				{backend.installCommand ? (
					<CodeBlock wrap label={t("images:installCommand")} text={backend.installCommand} />
				) : null}
			</div>
		</Notice>
	);
}

const AUTOMATIC = "auto";

function BackendsSection(): VNode | null {
	const info = currentSandbox();
	if (!info) return null;
	const backends = availableBackendsList.value;
	const automatic = defaultBackendId.value === AUTOMATIC;
	const detected = automatic ? backends.find((backend) => backend.available && backend.id === info.backend) : undefined;
	const active = automatic
		? AUTOMATIC
		: (backends.find((backend) => backend.available && backend.id === defaultBackendId.value)?.id ?? null);
	const advice = recommendation(info.os, info.backend);
	const saved = backends.find((backend) => backend.id === backendSaved.value);
	const savedText =
		backendSaved.value === AUTOMATIC
			? t("images:backendSavedAutomatic")
			: saved && t("images:backendSaved", { name: backendName(saved) });
	const defaultBadge = (
		<Badge tone="accent" size="sm">
			{t("images:activeDefault")}
		</Badge>
	);
	const automaticChoice: Choice<string> = {
		value: AUTOMATIC,
		title: detected ? t("images:automaticToday", { name: backendName(detected) }) : t("images:automatic"),
		icon: "refresh",
		meta: t("images:automaticHint"),
		badges: automatic ? defaultBadge : undefined,
		busy: backendSaving.value && automatic,
	};
	const backendChoices: Choice<string>[] = backends.map((backend) => ({
		value: backend.id,
		title: backendName(backend),
		icon: backend.kind === "remote" ? "globe" : "box",
		meta: backend.available ? t(backend.kind === "remote" ? "images:runsInCloud" : "images:runsHere") : undefined,
		badges: backend.id === active ? defaultBadge : undefined,
		disabledReason: backend.available ? undefined : t("images:notInstalled"),
		busy: backendSaving.value && backend.id === active,
	}));
	return (
		<Section title={t("images:availableBackends")} hint={t("images:availableBackendsHint")}>
			{backends.length > 0 ? (
				<div className="flex flex-col gap-2">
					<ChoiceCards
						label={t("images:availableBackends")}
						options={[automaticChoice, ...backendChoices]}
						value={active}
						activation="manual"
						onChange={changeDefaultBackend}
					/>
					<FormMessage error={backendError.value} success={savedText} />
				</div>
			) : backendsFailure.value ? (
				<RetryNotice
					title={t("images:backendsFailed")}
					retrying={backendsLoading.value}
					onRetry={fetchAvailableBackends}
				>
					{backendsFailure.value}
				</RetryNotice>
			) : (
				<Loading label={t("images:loadingBackends")} />
			)}
			{advice ? <Notice tone={advice.tone}>{advice.text}</Notice> : null}
			{backends
				.filter((backend) => !backend.available && (backend.installHint || backend.installCommand))
				.map((backend) => (
					<InstallNotice key={backend.id} backend={backend} inUse={info.backend} />
				))}
		</Section>
	);
}

function DefaultImageSection(): VNode {
	const current = defaultImage.value ?? currentSandbox()?.default_image ?? "";
	return (
		<Section title={t("images:defaultImage.title")} hint={t("images:defaultImage.description")}>
			<form
				className="flex max-w-160 flex-col gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					saveDefaultImage(current);
				}}
			>
				<div className="flex items-end gap-2">
					<TextField
						className="flex-1"
						label={t("images:defaultImage.title")}
						hideLabel
						mono
						placeholder="ubuntu:25.10"
						suggestions={images.value.map((image) => image.tag)}
						value={current}
						onInput={(value) => {
							defaultImage.value = value;
							defaultImageSaved.value = false;
						}}
					/>
					<SaveButton type="submit" saving={savingDefault.value} disabledReason={blockedWithoutRuntime()} />
				</div>
				<FormMessage
					error={defaultImageError.value}
					success={defaultImageSaved.value ? t("common:actions.saved") : undefined}
				/>
			</form>
		</Section>
	);
}

function SharedHomeFacts(): VNode {
	const shared = sharedHomeMode.value === "shared";
	const path = sharedHomeConfiguredPath.value;
	return (
		<KeyValue
			className="max-w-160"
			items={[
				{
					label: t("images:statusLabel"),
					value: (
						<Badge tone={shared ? "ok" : "neutral"}>
							{shared ? t("images:sharedEnabled") : t("images:sharedDisabled", { mode: sharedHomeMode.value })}
						</Badge>
					),
				},
				{ label: t("images:configuredPath"), value: path || t("images:defaultPath"), mono: !!path },
			]}
		/>
	);
}

function SharedHomeForm(): VNode {
	return (
		<form
			className="flex max-w-160 flex-col gap-4"
			onSubmit={(event) => {
				event.preventDefault();
				saveSharedHomeConfig();
			}}
		>
			<Checkbox
				id="sandboxSharedHomeEnabled"
				label={t("images:enableSharedHome")}
				checked={sharedHomeEnabled.value}
				onChange={(checked) => {
					sharedHomeEnabled.value = checked;
				}}
			/>
			<TextField
				id="sandboxSharedHomePath"
				label={t("images:sharedLocation")}
				mono
				placeholder="data_dir()/sandbox/home/shared"
				value={sharedHomePath.value}
				onInput={(value) => {
					sharedHomePath.value = value;
				}}
			/>
			<Actions>
				<SaveButton type="submit" saving={sharedHomeSaving.value} />
				<FormMessage error={sharedHomeErr.value} success={sharedHomeMsg.value} />
			</Actions>
		</form>
	);
}

function SharedHomeSettings(): VNode {
	if (sharedHomeNotRead.value) {
		return (
			<RetryNotice
				title={t("common:errors.sharedFolderLoadFailed")}
				retrying={sharedHomeLoading.value}
				onRetry={fetchSharedHomeConfig}
			>
				{sharedHomeNotRead.value}
			</RetryNotice>
		);
	}
	if (sharedHomeLoading.value) return <Loading />;
	return (
		<>
			<SharedHomeFacts />
			<SharedHomeForm />
		</>
	);
}

function SharedHomeSection(): VNode {
	return (
		<Section title={t("images:sharedHome")} hint={<RichText text={t("images:sharedHomeHint")} />}>
			<SharedHomeSettings />
		</Section>
	);
}

export function GeneralTab(): VNode {
	return (
		<>
			<BackendsSection />
			<DefaultImageSection />
			<SharedHomeSection />
		</>
	);
}
