// ── LLMs page: one configured provider ───────────────────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { accountSummary } from "../../account-format";
import { IconButton } from "../../components/ui/IconButton";
import { confirmAction } from "../../confirm";
import { formatDate, formatTime } from "../../format";
import { t } from "../../i18n";
import { openProviderSetup } from "../../providers";
import { AccountList } from "./AccountList";
import { ModelList } from "./ModelList";
import {
	busyProviders,
	detecting,
	isStarred,
	type ProviderGroup,
	type ProviderHealth,
	providerHealth,
	refreshProvider,
	removeProvider,
	testProvider,
	testResults,
} from "./state";

function authLabel(authType: string): string {
	if (authType === "oauth") return t("providers:oauth");
	if (authType === "local") return t("providers:local");
	return t("providers:apiKey");
}

/** API-key and OAuth providers can hold several accounts; local ones cannot. */
function supportsAccounts(group: ProviderGroup): boolean {
	return group.authType !== "local";
}

function resetTime(resetsAt: number): string {
	const date = new Date(resetsAt);
	const sameDay = date.toDateString() === new Date().toDateString();
	return sameDay ? formatTime(date) : formatDate(date, { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

function HealthBadge({ health }: { health: ProviderHealth }): VNode {
	switch (health.kind) {
		case "quota":
			return (
				<span className="an-badge an-badge--warn" data-testid="provider-status" data-status="quota">
					<span className="an-i an-i-clock an-i--sm" aria-hidden="true" />
					{t("providers:page.statusQuota")}
				</span>
			);
		case "error":
			return (
				<span
					className="an-badge an-badge--error"
					data-testid="provider-status"
					data-status="error"
					title={health.message}
				>
					<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
					{t("providers:page.statusError")}
				</span>
			);
		case "empty":
			return (
				<span className="an-badge" data-testid="provider-status" data-status="empty">
					{t("providers:page.statusEmpty")}
				</span>
			);
		default:
			return (
				<span className="an-badge an-badge--ok" data-testid="provider-status" data-status="ready">
					<span className="an-i an-i-check an-i--sm" aria-hidden="true" />
					{t("providers:page.statusReady")}
				</span>
			);
	}
}

function metaLine(group: ProviderGroup, health: ProviderHealth): string {
	const parts = [authLabel(group.authType), t("providers:page.modelCount", { count: group.models.length })];
	const starred = group.models.filter((model) => isStarred(group, model.id)).length;
	if (starred > 0) parts.push(t("providers:page.preferredCount", { count: starred }));
	if (health.kind === "quota") parts.push(t("providers:page.quotaResets", { time: resetTime(health.resetsAt) }));
	return parts.join(" · ");
}

/** The account calls use now, whatever set it. */
function AccountInUse({ group }: { group: ProviderGroup }): VNode | null {
	const account = group.info?.account;
	if (!account || group.authType === "local") return null;
	const blocked = account.status !== "ready" && account.status !== "limited";
	return (
		<div
			className={`an-item__sub wrap-anywhere${blocked ? " text-state-warn" : ""}`}
			data-testid="provider-account-in-use"
			data-status={account.status}
			title={account.reason || undefined}
		>
			{accountSummary(account)}
			{account.protection === "plain" ? ` · ${t("providers:accounts.plain")}` : ""}
		</div>
	);
}

interface ProviderRowProps {
	group: ProviderGroup;
}

export function ProviderRow({ group }: ProviderRowProps): VNode {
	const [open, setOpen] = useState(false);
	const health = providerHealth(group);
	const busy = busyProviders.value.get(group.provider);
	const test = testResults.value.get(group.provider);
	const name = group.displayName;

	function onRemove(): void {
		void confirmAction({
			title: t("providers:removeProviderConfirm", { name }),
			confirmLabel: t("providers:removeProviderConfirmLabel"),
			tone: "danger",
		}).then((yes) => {
			if (yes) void removeProvider(group);
		});
	}

	function onTest(): void {
		void confirmAction({
			title: t("providers:testProviderConfirm", { name }),
			text: t("providers:testProviderConfirmText", { name }),
			confirmLabel: t("providers:page.test", { name }),
		}).then((yes) => {
			if (yes) void testProvider(group);
		});
	}

	return (
		<section
			id={`provider-${group.provider}`}
			className="an-list providers-row"
			data-testid="provider-row"
			data-provider={group.provider}
			aria-label={name}
		>
			<div className="an-item">
				<span className="an-avatar" aria-hidden="true">
					{name.charAt(0).toUpperCase()}
				</span>
				<div className="grow basis-48 min-w-0">
					<div className="flex items-center gap-2 flex-wrap">
						<h3 className="an-item__title m-0">{name}</h3>
						<HealthBadge health={health} />
					</div>
					<div className="an-item__sub">{metaLine(group, health)}</div>
					<AccountInUse group={group} />
					{health.kind === "error" ? (
						<div className="an-item__sub text-state-error" data-testid="provider-error">
							{health.message}
						</div>
					) : test?.ok ? (
						<div className="an-item__sub text-state-ok">{t("providers:testSuccess")}</div>
					) : null}
				</div>
				<div className="flex items-center gap-1">
					<IconButton
						icon="refresh"
						label={t("providers:page.refreshProvider", { name })}
						busy={busy === "refresh"}
						disabled={detecting.value && busy !== "refresh"}
						onClick={() => void refreshProvider(group)}
						testId="provider-refresh"
					/>
					{group.models.length > 0 ? (
						<IconButton
							icon="play"
							label={t("providers:page.test", { name })}
							busy={busy === "test"}
							onClick={onTest}
							testId="provider-test"
						/>
					) : null}
					{group.info ? (
						<IconButton
							icon="edit"
							label={t("providers:page.edit", { name })}
							onClick={() => group.info && openProviderSetup(group.info)}
							testId="provider-edit"
						/>
					) : null}
					<IconButton
						icon="trash"
						tone="danger"
						label={t("providers:page.remove", { name })}
						busy={busy === "delete"}
						onClick={onRemove}
						testId="provider-remove"
					/>
					<IconButton
						icon={open ? "chevron-down" : "chevron-right"}
						label={open ? t("providers:page.hideModels", { name }) : t("providers:page.showModels", { name })}
						expanded={open}
						onClick={() => setOpen(!open)}
						testId="provider-toggle"
					/>
				</div>
			</div>
			{open && supportsAccounts(group) ? <AccountList group={group} /> : null}
			{open ? <ModelList group={group} /> : null}
		</section>
	);
}
