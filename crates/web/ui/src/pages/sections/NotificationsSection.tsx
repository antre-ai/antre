// ── Notifications section ─────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { SectionHeading, StatusMessage, SubHeading } from "../../components/forms";
import { RichText } from "../../components/RichText";
import { IconButton } from "../../components/ui/IconButton";
import { onEvent } from "../../events";
import { formatDate } from "../../format";
import { t } from "../../i18n";
import * as push from "../../push";
import { isNativeApp, isStandalone } from "../../pwa";
import { rerender } from "./_shared";

interface PushSubscription {
	endpoint: string;
	device?: string;
	ip?: string;
	created_at?: string;
}

interface PushServerStatus {
	subscription_count?: number;
	subscriptions?: PushSubscription[];
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Notifications section handles multiple states and conditions
export function NotificationsSection(): VNode {
	const [supported, setSupported] = useState(false);
	const [permission, setPermission] = useState("default");
	const [subscribed, setSubscribed] = useState(false);
	const [isLoading, setIsLoading] = useState(true);
	const [toggling, setToggling] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [serverStatus, setServerStatus] = useState<PushServerStatus | null>(null);
	const [testing, setTesting] = useState(false);
	const [testResult, setTestResult] = useState<string | null>(null);

	async function checkStatus(): Promise<void> {
		setIsLoading(true);
		rerender();

		const pushSupported = push.isPushSupported();
		setSupported(pushSupported);

		if (pushSupported) {
			setPermission(push.getPermissionState());
			await push.initPushState();
			setSubscribed(push.isSubscribed());

			const status = await push.getPushStatus();
			setServerStatus(status as PushServerStatus);
		}

		setIsLoading(false);
		rerender();
	}

	async function refreshStatus(): Promise<void> {
		const status = await push.getPushStatus();
		setServerStatus(status as PushServerStatus);
		rerender();
	}

	async function onRemoveSubscription(endpoint: string): Promise<void> {
		const result = await push.removeSubscription(endpoint);
		if (!result.success) {
			setError(result.error || t("common:errors.removeSubscriptionFailed"));
			rerender();
		}
	}

	useEffect(() => {
		checkStatus();
		const off = onEvent("push.subscriptions", () => {
			refreshStatus();
		});
		return off;
	}, []);

	async function onToggle(): Promise<void> {
		setError(null);
		setToggling(true);
		rerender();

		const result = subscribed ? await push.unsubscribeFromPush() : await push.subscribeToPush();

		if (result.success) {
			setSubscribed(!subscribed);
			if (!subscribed) setPermission("granted");
		} else {
			setError(
				result.error || (subscribed ? t("common:errors.unsubscribeFailed") : t("common:errors.subscribeFailed")),
			);
		}

		setToggling(false);
		rerender();
	}

	async function onSendTest(): Promise<void> {
		setTesting(true);
		setTestResult(null);
		rerender();

		const result = await push.sendTestNotification();
		if (result.success) {
			setTestResult(
				result.sent === 0
					? t("settings:notifications.noneAccepted")
					: t("settings:notifications.sentTo", { count: result.sent }),
			);
		} else {
			const accepted = result.sent ? ` ${t("settings:notifications.accepted", { count: result.sent })}` : "";
			setTestResult(`${result.error || t("common:errors.testNotificationFailed")}.${accepted}`);
		}

		// Sending prunes endpoints rejected as expired by the push service.
		await refreshStatus();
		setTesting(false);
		rerender();
	}

	if (isLoading) {
		return (
			<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
				<SectionHeading title={t("settings:notifications.title")} />
				<div className="text-xs text-[var(--muted)]">{t("common:status.loading")}</div>
			</div>
		);
	}

	if (isNativeApp()) {
		return (
			<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
				<SectionHeading title={t("settings:notifications.title")} />
				<div className="max-w-[600px] rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
					<p className="m-0 text-sm text-[var(--text)]">{t("settings:notifications.nativeApp")}</p>
					<p className="mt-2 mb-0 text-xs text-[var(--muted)]">{t("settings:notifications.nativeAppHint")}</p>
				</div>
			</div>
		);
	}

	if (!supported) {
		return (
			<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
				<SectionHeading title={t("settings:notifications.title")} />
				<div className="max-w-[600px] rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
					<p className="m-0 text-sm text-[var(--text)]">{t("settings:notifications.notSupported")}</p>
					<p className="mt-2 mb-0 text-xs text-[var(--muted)]">{t("settings:notifications.trySupportedBrowser")}</p>
				</div>
			</div>
		);
	}

	if (serverStatus === null) {
		return (
			<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
				<SectionHeading title={t("settings:notifications.title")} />
				<div className="max-w-[600px] rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
					<p className="m-0 text-sm text-[var(--text)]">{t("settings:notifications.notConfigured")}</p>
					<p className="mt-2 mb-0 text-xs text-[var(--muted)]">
						<RichText text={t("settings:notifications.featureNotBuiltRich")} />
					</p>
				</div>
			</div>
		);
	}

	const standalone = isStandalone();
	const needsInstall = !standalone && /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:notifications.title")} />
			<p className="m-0 max-w-[600px] text-xs leading-relaxed text-[var(--muted)]">
				{t("settings:notifications.description")}
			</p>

			<div className="max-w-[600px]">
				<div className="provider-item mb-0">
					<div className="min-w-0 flex-1">
						<div className="provider-item-name text-sm">{t("settings:notifications.pushNotifications")}</div>
						<div className="mt-0.5 text-xs text-[var(--muted)]">
							{needsInstall
								? t("settings:notifications.addToDock")
								: subscribed
									? t("settings:notifications.willReceive")
									: permission === "denied"
										? t("settings:notifications.blocked")
										: t("settings:notifications.enableHint")}
						</div>
					</div>
					<button
						type="button"
						className={`provider-btn ${subscribed ? "provider-btn-danger" : ""}`}
						onClick={onToggle}
						disabled={toggling || permission === "denied" || needsInstall}
						aria-busy={toggling}
						aria-label={subscribed ? t("settings:notifications.disablePush") : t("settings:notifications.enablePush")}
					>
						{toggling
							? subscribed
								? t("settings:notifications.disabling")
								: t("settings:notifications.enabling")
							: subscribed
								? t("common:actions.disable")
								: t("common:actions.enable")}
					</button>
				</div>
				<div role="alert" aria-live="assertive">
					<StatusMessage error={error} className="text-xs mt-2" />
				</div>

				{(serverStatus?.subscription_count || 0) > 0 ? (
					<div className="provider-item mt-1.5 mb-0">
						<div className="min-w-0 flex-1">
							<div className="provider-item-name text-sm">{t("settings:notifications.testTitle")}</div>
							<div className="mt-0.5 text-xs text-[var(--muted)]">{t("settings:notifications.testHint")}</div>
						</div>
						<button
							type="button"
							className="provider-btn provider-btn-secondary"
							onClick={onSendTest}
							disabled={testing}
							aria-busy={testing}
							aria-label={t("settings:notifications.sendTest")}
						>
							{testing ? t("settings:notifications.sending") : t("common:actions.send")}
						</button>
					</div>
				) : null}
				<div className="mt-2 text-xs text-[var(--muted)]" role="status" aria-live="polite" aria-atomic="true">
					{testResult}
				</div>
			</div>

			<p className="m-0 max-w-[600px] text-xs leading-relaxed text-[var(--muted)]">
				{t("settings:notifications.grouping")}
			</p>

			{needsInstall ? (
				<div className="max-w-[600px] rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
					<p className="m-0 text-sm font-medium text-[var(--text)]">{t("settings:notifications.installRequired")}</p>
					<p className="mt-2 mb-0 text-xs text-[var(--muted)]">
						<RichText text={t("settings:notifications.safariInstall")} />
					</p>
				</div>
			) : null}

			{permission === "denied" && !needsInstall ? (
				<div className="max-w-[600px] rounded-md border border-[var(--error)] bg-[var(--surface)] px-4 py-3">
					<p className="m-0 text-sm font-medium text-[var(--error)]">
						{t("settings:notifications.notificationsBlocked")}
					</p>
					<p className="mt-2 mb-0 text-xs text-[var(--muted)]">{t("settings:notifications.blockedExplanation")}</p>
				</div>
			) : null}

			<div className="mt-2 max-w-[600px] border-t border-[var(--border)] pt-4">
				<SubHeading title={t("settings:notifications.subscribed", { count: serverStatus?.subscription_count || 0 })} />
				{(serverStatus?.subscriptions?.length || 0) > 0 ? (
					<div className="flex flex-col gap-1.5">
						{serverStatus?.subscriptions?.map((sub) => (
							<div className="provider-item mb-0" key={sub.endpoint}>
								<div className="min-w-0 flex-1">
									<div className="provider-item-name text-[.85rem]">{sub.device}</div>
									<div className="mt-0.5 flex flex-wrap gap-3 text-[.7rem] text-[var(--muted)]">
										{sub.ip ? <span className="font-mono">{sub.ip}</span> : null}
										<time dateTime={sub.created_at}>{formatDate(sub.created_at)}</time>
									</div>
								</div>
								<IconButton
									icon="trash"
									tone="danger"
									label={t("common:actions.remove")}
									onClick={() => onRemoveSubscription(sub.endpoint)}
								/>
							</div>
						))}
					</div>
				) : (
					<div className="py-1 text-xs text-[var(--muted)]">{t("settings:notifications.noDevicesYet")}</div>
				)}
			</div>
		</div>
	);
}
