import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Button } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { IconButton } from "../components/ui/IconButton";
import { List } from "../components/ui/List";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { Progress } from "../components/ui/Progress";
import { EmptyState, Loading } from "../components/ui/States";
import { onEvent } from "../events";
import { t } from "../i18n";
import { openProviderModal } from "../providers";
import { ProviderSetupDialog } from "../providers/SetupDialog";
import { closeProviderSetup } from "../providers/setup";
import { connected } from "../signals";
import * as S from "../state";
import { fetchKeyFiles, refreshLoadedAccounts } from "./providers/accounts";
import { focusAfterRemoval } from "./providers/focus";
import { KeyBackups, PendingKeyImport } from "./providers/KeyBackups";
import { ProviderRow } from "./providers/ProviderRow";
import {
	cancelRefresh,
	detecting,
	detectProgress,
	detectSummary,
	fetchProviders,
	groupProviders,
	handleModelsUpdated,
	loading,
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

/** What the last refresh found. */
function RefreshSummary(): VNode {
	const summary = detecting.value ? null : detectSummary.value;
	return (
		<div role="status" className="text-small text-ink-muted empty:hidden">
			{summary
				? t("providers:detectSummary", {
						supported: summary.supported,
						unsupported: summary.unsupported,
						total: summary.total,
					})
				: null}
		</div>
	);
}

function AddProviderButton({ testId }: { testId: string }): VNode {
	return (
		<Button
			variant="primary"
			icon="plus"
			data-testid={testId}
			onClick={() => {
				if (connected.value) openProviderModal();
			}}
		>
			{t("providers:addLlm")}
		</Button>
	);
}

function ProviderList(): VNode {
	const box = useRef<HTMLDivElement>(null);
	const groups = groupProviders();
	return (
		<div ref={box} tabIndex={-1}>
			{groups.length > 0 ? (
				<List label={t("providers:title")} data-testid="providers-configured-list">
					{groups.map((group) => (
						<ProviderRow key={group.provider} group={group} onRemoved={() => focusAfterRemoval(box.current)} />
					))}
				</List>
			) : loading.value ? (
				<Loading block />
			) : (
				<EmptyState
					icon="cpu"
					title={t("providers:noProvidersConfigured")}
					action={<AddProviderButton testId="providers-add-first" />}
					data-testid="providers-empty-state"
				/>
			)}
		</div>
	);
}

function ProvidersPageComponent(): VNode {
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
		<div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
			<Page>
				<PageHeader
					id="providersTitle"
					title={t("providers:title")}
					subtitle={t("providers:description")}
					actions={
						<>
							<IconButton
								icon="refresh"
								size="md"
								label={t("providers:page.refreshAll")}
								busy={detecting.value}
								disabled={!connected.value}
								onClick={() => void refreshAll()}
								testId="providers-detect-models"
							/>
							<AddProviderButton testId="providers-add-llm" />
						</>
					}
				/>
				{pageError.value ? (
					<Notice tone="warn" live="alert">
						{pageError.value}
					</Notice>
				) : null}
				<RefreshProgress />
				<RefreshSummary />
				<div aria-live="polite" className="empty:hidden">
					<PendingKeyImport />
				</div>
				<KeyBackups />
				<ProviderList />
			</Page>
			<ProviderSetupDialog />
		</div>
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
