// ── LLMs page (Preact + Signals) ──────────────────────────────

import type { VNode } from "preact";
import { render } from "preact";
import { useEffect } from "preact/hooks";
import { IconButton } from "../components/ui/IconButton";
import { onEvent } from "../events";
import { t } from "../i18n";
import { openProviderModal } from "../providers";
import { connected } from "../signals";
import * as S from "../state";
import { ConfirmDialog } from "../ui";
import { fetchKeyFiles, refreshLoadedAccounts } from "./providers/accounts";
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
	if (detecting.value) {
		const progress = detectProgress.value;
		const total = progress?.total || 0;
		const percent = total > 0 ? Math.round(((progress?.checked || 0) / total) * 100) : 0;
		return (
			<div className="an-row providers-progress" role="status">
				<div
					className="flex-1 h-1.5 overflow-hidden rounded-corner-pill bg-raised-2"
					role="progressbar"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={percent}
					aria-label={t("providers:page.refreshing")}
				>
					<div className="h-full bg-lake transition-all duration-150" style={{ width: `${percent}%` }} />
				</div>
				<span className="an-item__sub tabular-nums">
					{t("providers:probingModels", { checked: progress?.checked || 0, total, pct: percent })}
				</span>
				<IconButton icon="stop" label={t("providers:stopDetection")} onClick={() => void cancelRefresh()} />
			</div>
		);
	}
	const summary = detectSummary.value;
	if (!summary) return null;
	return (
		<div className="an-item__sub" role="status">
			{t("providers:detectSummary", {
				supported: summary.supported,
				unsupported: summary.unsupported,
				total: summary.total,
			})}
		</div>
	);
}

function ProviderList(): VNode {
	const groups = groupProviders();
	if (groups.length === 0) {
		if (loading.value) {
			return (
				<div id="providersLoadingState" className="an-item__sub">
					{t("common:status.loading")}
				</div>
			);
		}
		return (
			<div id="providersEmptyState" data-testid="providers-empty-state" className="an-list an-empty">
				<span className="an-i an-i-cpu an-i--lg" aria-hidden="true" />
				<div>{t("providers:noProvidersConfigured")}</div>
				<button type="button" className="an-btn an-btn--primary" onClick={() => openProviderModal()}>
					<span className="an-i an-i-plus" aria-hidden="true" />
					{t("providers:addLlm")}
				</button>
			</div>
		);
	}
	return (
		<div id="providersConfiguredList" data-testid="providers-configured-list" className="an-col providers-list gap-3">
			{groups.map((group) => (
				<ProviderRow key={group.provider} group={group} />
			))}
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
		<>
			<div className="an-root flex-1 flex flex-col min-w-0 overflow-y-auto">
				<div className="providers-page an-col w-full max-w-[880px] gap-4 px-4 py-6 md:px-8">
					<header className="an-row providers-header items-start gap-2">
						<div className="an-grow">
							<h2 id="providersTitle" className="an-page-title">
								{t("providers:title")}
							</h2>
							<p className="an-page-sub">{t("providers:description")}</p>
						</div>
						<IconButton
							icon="refresh"
							size="md"
							label={t("providers:page.refreshAll")}
							busy={detecting.value}
							disabled={!connected.value}
							onClick={() => void refreshAll()}
							testId="providers-detect-models"
							className="providers-refresh-all"
						/>
						<button
							id="providersAddLlmBtn"
							type="button"
							data-testid="providers-add-llm"
							className="an-btn an-btn--primary"
							onClick={() => {
								if (connected.value) openProviderModal();
							}}
						>
							<span className="an-i an-i-plus" aria-hidden="true" />
							{t("providers:addLlm")}
						</button>
					</header>
					{pageError.value ? (
						<div className="an-banner an-banner--warn" role="alert">
							<span className="an-i an-i-warn" aria-hidden="true" />
							<span>{pageError.value}</span>
						</div>
					) : null}
					<RefreshProgress />
					<PendingKeyImport />
					<KeyBackups />
					<ProviderList />
				</div>
			</div>
			<ConfirmDialog />
		</>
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
	if (providersContainer) render(null, providersContainer);
	providersContainer = null;
}
