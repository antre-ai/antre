import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useLayoutEffect } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { RetryNotice } from "../components/ui/Failures";
import { IconButton } from "../components/ui/IconButton";
import { focusNext } from "../components/ui/kept-focus";
import { List } from "../components/ui/List";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { Progress } from "../components/ui/Progress";
import { EmptyState, Loading } from "../components/ui/States";
import { onEvent } from "../events";
import { t } from "../i18n";
import { openProviderModal } from "../providers";
import { ProviderSetupDialog } from "../providers/SetupDialog";
import { closeProviderSetup, setupStep } from "../providers/setup";
import { connected } from "../signals";
import * as S from "../state";
import { fetchKeyFiles, refreshLoadedAccounts } from "./providers/accounts";
import { KeyBackups, PendingKeyImport } from "./providers/KeyBackups";
import { ProviderRow } from "./providers/ProviderRow";
import {
	cancelRefresh,
	detecting,
	detectProgress,
	detectStopped,
	detectSummary,
	fetchProviders,
	groupProviders,
	handleModelsUpdated,
	loadError,
	loaded,
	type ProviderGroup,
	pageError,
	refreshAll,
} from "./providers/state";

function RefreshProgress(): VNode | null {
	if (!detecting.value) return null;
	const { checked = 0, total = 0 } = detectProgress.value ?? {};
	const percent = total > 0 ? Math.round((checked / total) * 100) : 0;
	return (
		<div className="flex items-end gap-2">
			<Progress
				className="min-w-0 flex-1"
				label={t("providers:page.refreshing")}
				value={percent}
				detail={t("providers:probingModels", { checked, total, pct: percent })}
			/>
			<IconButton icon="stop" label={t("providers:stopDetection")} onClick={() => void cancelRefresh()} />
		</div>
	);
}

/** What the last refresh found, and whether it was stopped. */
function RefreshSummary(): VNode {
	const summary = detecting.value ? null : detectSummary.value;
	const lines = [
		detectStopped.value ? t("providers:detectionCancelled") : "",
		summary
			? t("providers:detectSummary", {
					supported: summary.supported,
					unsupported: summary.unsupported,
					count: summary.total,
				})
			: "",
	].filter(Boolean);
	return (
		<div role="status" className="text-small text-ink-muted empty:absolute">
			{lines.length > 0 ? lines.join(" ") : null}
		</div>
	);
}

/** At the top of the page, or in the middle of an empty one: never both. */
function AddProviderButton(): VNode {
	return (
		<Button
			variant="primary"
			icon="plus"
			data-testid="providers-add"
			onClick={() => {
				if (connected.value) openProviderModal();
			}}
		>
			{t("providers:addProvider")}
		</Button>
	);
}

function ActionFailure(): VNode | null {
	const failure = pageError.value;
	if (!failure) return null;
	return (
		<Notice tone="error" title={failure.title} data-testid="providers-action-error">
			{failure.reason || undefined}
		</Notice>
	);
}

function LoadFailure(): VNode | null {
	if (!loadError.value) return null;
	return (
		<RetryNotice
			title={t("providers:failedToLoadProviders")}
			onRetry={() => void fetchProviders()}
			data-testid="providers-load-error"
		>
			{loadError.value}
		</RetryNotice>
	);
}

function ProviderList({ groups }: { groups: ProviderGroup[] }): VNode | null {
	if (groups.length > 0) {
		return (
			<List label={t("providers:title")} data-testid="providers-configured-list">
				{groups.map((group) => (
					<ProviderRow key={group.provider} group={group} />
				))}
			</List>
		);
	}
	if (loaded.value) {
		return (
			<EmptyState
				icon="cpu"
				title={t("providers:noProvidersConfigured")}
				action={<AddProviderButton />}
				data-testid="providers-empty-state"
			>
				{t("providers:noProvidersHint")}
			</EmptyState>
		);
	}
	return loadError.value ? null : <Loading block />;
}

function ProvidersPageComponent(): VNode {
	const groups = groupProviders();
	const settingUp = setupStep.value !== null;

	// The first provider takes the place of the button that opened the window.
	useLayoutEffect(() => (settingUp ? () => focusNext("li[data-provider] button") : undefined), [settingUp]);

	useEffect(() => {
		if (connected.value) {
			void fetchProviders();
			void fetchKeyFiles();
		}
		return onEvent("models.updated", handleModelsUpdated);
	}, [connected.value]);

	S.setRefreshProvidersPage(() => {
		void fetchProviders();
		void fetchKeyFiles();
		refreshLoadedAccounts();
	});

	return (
		<Page scrolls>
			<PageHeader
				id="providersTitle"
				title={t("providers:title")}
				subtitle={t("providers:description")}
				actions={
					<>
						<Button
							icon="refresh"
							aria-label={t("providers:page.refreshAll")}
							title={t("providers:page.refreshAll")}
							busy={detecting.value}
							disabled={!connected.value}
							onClick={() => void refreshAll()}
							data-testid="providers-detect-models"
						>
							{t("skills:refresh")}
						</Button>
						{groups.length > 0 || !loaded.value ? <AddProviderButton /> : null}
					</>
				}
			/>
			<LoadFailure />
			<ActionFailure />
			<RefreshProgress />
			<RefreshSummary />
			<div aria-live="polite" className="empty:absolute">
				<PendingKeyImport />
			</div>
			<KeyBackups />
			<ProviderList groups={groups} />
			<ProviderSetupDialog />
		</Page>
	);
}

let providersContainer: HTMLElement | null = null;

export function initProviders(container: HTMLElement): void {
	providersContainer = container;
	container.style.cssText = "flex-direction:column;padding:0;overflow:hidden;";
	render(<ProvidersPageComponent />, container);
}

export function teardownProviders(): void {
	S.setRefreshProvidersPage(null);
	closeProviderSetup();
	if (providersContainer) render(null, providersContainer);
	providersContainer = null;
}
