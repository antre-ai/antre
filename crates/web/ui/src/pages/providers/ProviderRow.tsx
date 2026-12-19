import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { accountSummary } from "../../account-format";
import { Badge, type BadgeProps } from "../../components/ui/Badge";
import { IconButton } from "../../components/ui/IconButton";
import { Avatar, ListRow } from "../../components/ui/List";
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

/** The account calls use now, whatever set it. */
function AccountInUse({ group }: { group: ProviderGroup }): VNode | null {
	const account = group.info?.account;
	if (!(account && supportsAccounts(group))) return null;
	const blocked = account.status !== "ready" && account.status !== "limited";
	return (
		<div
			className={blocked ? "text-state-warn" : undefined}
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
	/** Once the row is gone, with the button that had the focus. */
	onRemoved: () => void;
}

function ProviderActions({ group, onRemoved }: ProviderRowProps): VNode {
	const { info } = group;
	const name = group.displayName;
	const busy = busyProviders.value.get(group.provider);

	async function onRemove(): Promise<void> {
		const yes = await confirmAction({
			title: t("providers:removeProviderConfirm", { name }),
			text: t("providers:removeProviderConfirmText"),
			confirmLabel: t("providers:removeProviderConfirmLabel"),
			tone: "danger",
		});
		if (!yes) return;
		await removeProvider(group);
		onRemoved();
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
export function ProviderRow({ group, onRemoved }: ProviderRowProps): VNode {
	const [open, setOpen] = useState(false);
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
					<AccountInUse group={group} />
					{tested ? <div className="text-state-ok">{t("providers:testSuccess")}</div> : null}
				</>
			}
			error={health.kind === "error" ? <span data-testid="provider-error">{health.message}</span> : null}
			actions={<ProviderActions group={group} onRemoved={onRemoved} />}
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
