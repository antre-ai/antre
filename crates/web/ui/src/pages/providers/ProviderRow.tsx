import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { accountSummary, isLoggedOut } from "../../account-format";
import { Badge, type BadgeProps } from "../../components/ui/Badge";
import { IconButton } from "../../components/ui/IconButton";
import { Avatar, ListRow } from "../../components/ui/List";
import { confirmAction } from "../../confirm";
import { formatDate, formatTime } from "../../format";
import { t } from "../../i18n";
import { openProviderSetup } from "../../providers";
import type { ProviderAccountSummary } from "../../types/account";
import { AccountList } from "./AccountList";
import { ModelList } from "./ModelList";
import {
	busyProviders,
	detecting,
	isStarred,
	type ProviderGroup,
	type ProviderHealth,
	providerHealth,
	providerRefusals,
	providerToOpen,
	refreshProvider,
	removeProvider,
	testFailure,
	testProvider,
	testResults,
	unusableReason,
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

const HEALTH: Record<ProviderHealth["kind"], Pick<BadgeProps, "tone" | "icon"> & { text: string }> = {
	quota: { tone: "warn", icon: "clock", text: "statusQuota" },
	error: { tone: "error", icon: "x", text: "statusError" },
	empty: { text: "statusEmpty" },
	ready: { tone: "ok", icon: "check", text: "statusReady" },
};

function HealthBadge({ health }: { health: ProviderHealth }): VNode {
	const { tone, icon, text } = HEALTH[health.kind];
	return (
		<Badge size="sm" tone={tone} icon={icon} data-testid="provider-status" data-status={health.kind}>
			{t(`providers:page.${text}`)}
		</Badge>
	);
}

function metaLine(group: ProviderGroup, health: ProviderHealth): string {
	const parts = [authLabel(group.authType)];
	// Without any, the badge says so.
	if (group.models.length > 0) parts.push(t("providers:page.modelCount", { count: group.models.length }));
	const starred = group.models.filter((model) => isStarred(group, model.id)).length;
	if (starred > 0) parts.push(t("providers:page.preferredCount", { count: starred }));
	if (health.kind === "quota") parts.push(t("providers:page.quotaResets", { time: resetTime(health.resetsAt) }));
	return parts.join(" · ");
}

/** Why the account in use cannot answer. Once `open`, the words of the provider about a limit are in the row of the account. */
function blockedReason(account: ProviderAccountSummary, open: boolean): string {
	if (isLoggedOut(account)) return t("providers:accounts.loginAgain");
	switch (account.status) {
		case "locked":
			return t("providers:accounts.lockedHint");
		case "ignored":
			return t("providers:accounts.ignoredHint");
		case "missing":
			return account.origin === "env" ? t("providers:accounts.missingVariable") : account.reason || "";
		case "limited":
			return open ? "" : account.reason || "";
		default:
			return "";
	}
}

/** The account calls use now, whatever set it. */
function AccountInUse({ group, open }: { group: ProviderGroup; open: boolean }): VNode | null {
	const account = group.info?.account;
	if (!(account && supportsAccounts(group))) return null;
	const blocked = account.status !== "ready" && account.status !== "limited";
	const reason = blockedReason(account, open);
	return (
		<div className={blocked ? "text-state-warn" : undefined}>
			<div data-testid="provider-account-in-use" data-status={account.status}>
				{accountSummary(account)}
				{account.protection === "plain" ? ` · ${t("providers:accounts.plain")}` : ""}
			</div>
			{reason ? (
				<div className="line-clamp-2" data-testid="provider-account-reason">
					{reason}
				</div>
			) : null}
		</div>
	);
}

/** What is wrong with the provider, and what was just refused. */
function RowErrors({ group, health }: { group: ProviderGroup; health: ProviderHealth }): VNode | null {
	const failure = testFailure(group);
	const unusable = !failure && health.kind === "error" ? unusableReason(group) : "";
	const refusal = providerRefusals.value.get(group.provider);
	const refused = refusal && !refusal.modelId ? refusal.message : "";
	if (!(failure || unusable || refused)) return null;
	// Over the button that covers the row with a finger too: this is the text that the support asks for.
	return (
		<div className="relative w-fit" data-testid="provider-error">
			{unusable ? <div>{unusable}</div> : null}
			{failure ? <div role="alert">{failure}</div> : null}
			{refused ? <div role="alert">{refused}</div> : null}
		</div>
	);
}

interface ProviderRowProps {
	group: ProviderGroup;
}

function ProviderActions({ group }: ProviderRowProps): VNode {
	const { info } = group;
	const name = group.displayName;
	const busy = busyProviders.value.get(group.provider);

	async function onRemove(): Promise<void> {
		const yes = await confirmAction({
			title: t("providers:removeProviderConfirm", { name }),
			text: t(`providers:${supportsAccounts(group) ? "removeProviderConfirmText" : "removeLocalConfirmText"}`),
			confirmLabel: t("providers:removeProviderConfirmLabel"),
			tone: "danger",
		});
		if (yes) void removeProvider(group);
	}

	async function onTest(): Promise<void> {
		const yes = await confirmAction({
			title: t("providers:testProviderConfirm", { name }),
			text: t("providers:testProviderConfirmText", { name }),
			confirmLabel: t("providers:page.test", { name }),
		});
		if (yes) void testProvider(group);
	}

	return (
		<>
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
					onClick={() => void onTest()}
					testId="provider-test"
				/>
			) : null}
			{info ? (
				<IconButton
					icon="edit"
					label={t("providers:page.edit", { name })}
					onClick={() => openProviderSetup(info)}
					testId="provider-edit"
				/>
			) : null}
			<IconButton
				icon="trash"
				tone="danger"
				label={t("providers:page.remove", { name })}
				busy={busy === "delete"}
				onClick={() => void onRemove()}
				testId="provider-remove"
			/>
		</>
	);
}

/** One configured provider. Opens on its accounts and its models. */
export function ProviderRow({ group }: ProviderRowProps): VNode {
	const [open, setOpen] = useState(() => providerToOpen.peek() === group.provider);
	useEffect(() => {
		if (providerToOpen.peek() !== group.provider) return;
		providerToOpen.value = null;
		document.getElementById(`provider-${group.provider}`)?.scrollIntoView({ block: "nearest" });
	}, []);
	const health = providerHealth(group);
	const tested = testResults.value.get(group.provider)?.ok && health.kind !== "error";
	return (
		<ListRow
			id={`provider-${group.provider}`}
			data-testid="provider-row"
			data-provider={group.provider}
			leading={<Avatar>{group.displayName.charAt(0).toUpperCase()}</Avatar>}
			title={group.displayName}
			badges={<HealthBadge health={health} />}
			meta={
				<>
					<div>{metaLine(group, health)}</div>
					<AccountInUse group={group} open={open} />
					<div role="status" className="text-state-ok">
						{tested ? t("providers:testSuccess") : null}
					</div>
				</>
			}
			error={<RowErrors group={group} health={health} />}
			actions={<ProviderActions group={group} />}
			onSelect={() => setOpen(!open)}
			expanded={open}
		>
			{open ? (
				<div className="flex flex-col gap-6 py-2">
					{supportsAccounts(group) ? <AccountList group={group} /> : null}
					<ModelList group={group} />
				</div>
			) : null}
		</ListRow>
	);
}
