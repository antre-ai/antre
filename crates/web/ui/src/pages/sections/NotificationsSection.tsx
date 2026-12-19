// ── Notifications section ─────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Switch } from "../../components/ui/Checkbox";
import { IconButton } from "../../components/ui/IconButton";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { onEvent } from "../../events";
import { formatDate } from "../../format";
import { t } from "../../i18n";
import * as push from "../../push";
import { isNativeApp, isStandalone } from "../../pwa";
import { SettingsSectionPage } from "./SettingsSectionPage";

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
	}

	async function refreshStatus(): Promise<void> {
		const status = await push.getPushStatus();
		setServerStatus(status as PushServerStatus);
	}

	async function onRemoveSubscription(endpoint: string): Promise<void> {
		const result = await push.removeSubscription(endpoint);
		if (!result.success) {
			setError(result.error || t("common:errors.removeSubscriptionFailed"));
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
	}

	async function onSendTest(): Promise<void> {
		setTesting(true);
		setTestResult(null);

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
	}

	const title = t("settings:notifications.title");

	if (isLoading) {
		return (
			<SettingsSectionPage title={title}>
				<Loading block />
			</SettingsSectionPage>
		);
	}

	if (isNativeApp()) {
		return (
			<SettingsSectionPage title={title}>
				<Notice tone="neutral" title={t("settings:notifications.nativeApp")}>
					{t("settings:notifications.nativeAppHint")}
				</Notice>
			</SettingsSectionPage>
		);
	}

	if (!supported) {
		return (
			<SettingsSectionPage title={title}>
				<Notice tone="neutral" title={t("settings:notifications.notSupported")}>
					{t("settings:notifications.trySupportedBrowser")}
				</Notice>
			</SettingsSectionPage>
		);
	}

	if (serverStatus === null) {
		return (
			<SettingsSectionPage title={title}>
				<Notice tone="neutral" title={t("settings:notifications.notConfigured")}>
					<RichText text={t("settings:notifications.featureNotBuiltRich")} />
				</Notice>
			</SettingsSectionPage>
		);
	}

	const standalone = isStandalone();
	const needsInstall = !standalone && /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);
	const subscriptions = serverStatus.subscriptions ?? [];
	const pushHint = toggling
		? subscribed
			? "disabling"
			: "enabling"
		: needsInstall
			? "addToDock"
			: subscribed
				? "willReceive"
				: permission === "denied"
					? "blocked"
					: "enableHint";

	return (
		<SettingsSectionPage title={title} subtitle={t("settings:notifications.description")}>
			<div className="flex flex-col gap-3">
				<List>
					<ListRow
						title={t("settings:notifications.pushNotifications")}
						meta={t(`settings:notifications.${pushHint}`)}
						actions={
							<Switch
								label={t("settings:notifications.pushNotifications")}
								hideLabel
								checked={subscribed}
								onChange={onToggle}
								busy={toggling}
								disabled={permission === "denied" || needsInstall}
							/>
						}
					/>
					{(serverStatus.subscription_count || 0) > 0 ? (
						<ListRow
							title={t("settings:notifications.testTitle")}
							meta={t("settings:notifications.testHint")}
							actions={
								<Button size="sm" busy={testing} onClick={onSendTest}>
									{testing ? t("settings:notifications.sending") : t("settings:notifications.sendTest")}
								</Button>
							}
						/>
					) : null}
				</List>
				{error ? <FormMessage error={error} /> : null}
				<div className="text-xs text-ink-muted">
					<div role="status" aria-atomic="true">
						{testResult ? <p className="m-0 mb-3">{testResult}</p> : null}
					</div>
					<p className="m-0">{t("settings:notifications.grouping")}</p>
				</div>
			</div>

			{needsInstall ? (
				<Notice title={t("settings:notifications.installRequired")}>
					<RichText text={t("settings:notifications.safariInstall")} />
				</Notice>
			) : null}

			{permission === "denied" && !needsInstall ? (
				<Notice tone="error" live="off" title={t("settings:notifications.notificationsBlocked")}>
					{t("settings:notifications.blockedExplanation")}
				</Notice>
			) : null}

			<Section title={t("settings:notifications.subscribed", { count: serverStatus.subscription_count || 0 })}>
				{subscriptions.length > 0 ? (
					<List>
						{subscriptions.map((sub) => (
							<ListRow
								key={sub.endpoint}
								title={sub.device}
								meta={
									<span className="flex flex-wrap gap-x-3">
										{sub.ip ? <span className="font-code">{sub.ip}</span> : null}
										<time dateTime={sub.created_at}>{formatDate(sub.created_at)}</time>
									</span>
								}
								actions={
									<IconButton
										icon="trash"
										tone="danger"
										label={t("common:actions.remove")}
										onClick={() => onRemoveSubscription(sub.endpoint)}
									/>
								}
							/>
						))}
					</List>
				) : (
					<EmptyState compact title={t("settings:notifications.noDevicesYet")} />
				)}
			</Section>
		</SettingsSectionPage>
	);
}
