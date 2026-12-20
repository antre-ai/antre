// ── Notifications section ─────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Switch } from "../../components/ui/Checkbox";
import { RetryNotice } from "../../components/ui/Failures";
import { IconButton } from "../../components/ui/IconButton";
import { List, ListRow } from "../../components/ui/List";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { onEvent } from "../../events";
import { formatDate } from "../../format";
import { t } from "../../i18n";
import { isMobileApp } from "../../native-app";
import * as push from "../../push";
import { isStandalone } from "../../pwa";
import { reasonOf } from "../../refusal";
import { showToast } from "../../ui";

interface PushSubscription {
	endpoint: string;
	device: string;
	ip?: string;
	created_at?: string;
}

interface PushServerStatus {
	subscription_count?: number;
	subscriptions?: PushSubscription[];
}

interface Failure {
	text: string;
	detail?: string;
}

function needsInstall(): boolean {
	return !isStandalone() && /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);
}

function FailureNotice({ failure }: { failure: Failure | null }): VNode | null {
	if (!failure) return null;
	return (
		<Notice tone="error" details={failure.detail}>
			{failure.text}
		</Notice>
	);
}

interface PushRowsProps {
	permission: NotificationPermission;
	subscribed: boolean;
	onSubscribed: (subscribed: boolean) => void;
	deviceCount: number;
	onTested: () => Promise<void>;
}

/** The switch of this device, and the test of all of them. */
function PushRows({ permission, subscribed, onSubscribed, deviceCount, onTested }: PushRowsProps): VNode {
	const [toggling, setToggling] = useState(false);
	const [testing, setTesting] = useState(false);
	const [failure, setFailure] = useState<Failure | null>(null);
	const [sent, setSent] = useState<string | null>(null);
	const unavailable = !subscribed && (permission === "denied" || needsInstall());

	function hint(): string {
		if (toggling) return t(subscribed ? "settings:notifications.disabling" : "settings:notifications.enabling");
		if (subscribed) return t("settings:notifications.willReceive");
		return t(unavailable ? "settings:notifications.offHere" : "settings:notifications.enableHint");
	}

	async function onToggle(): Promise<void> {
		setFailure(null);
		setSent(null);
		setToggling(true);
		const result = subscribed ? await push.unsubscribeFromPush() : await push.subscribeToPush();
		setToggling(false);
		onSubscribed(result.success ? !subscribed : subscribed);
		// When the browser was just told to block, the notice above says it and how to undo it.
		if (!result.success && push.getPermissionState() !== "denied") {
			setFailure({ text: result.error ?? "", detail: result.detail });
		}
	}

	async function onSendTest(): Promise<void> {
		setFailure(null);
		setSent(null);
		setTesting(true);
		const result = await push.sendTestNotification();
		const reached = result.sent ? t("settings:notifications.sentTo", { count: result.sent }) : "";
		if (!result.success) setFailure({ text: [result.error, reached].filter(Boolean).join(" "), detail: result.detail });
		else if (reached) setSent(reached);
		else setFailure({ text: t("settings:notifications.noneAccepted") });
		// Sending prunes endpoints rejected as expired by the push service.
		await onTested();
		setTesting(false);
	}

	return (
		<div className="flex flex-col gap-3">
			<List>
				<ListRow
					title={t("settings:notifications.pushNotifications")}
					meta={hint()}
					actions={
						<Switch
							label={t("settings:notifications.pushNotifications")}
							hideLabel
							checked={subscribed}
							onChange={onToggle}
							busy={toggling}
							disabledReason={unavailable ? hint() : undefined}
						/>
					}
				/>
				{deviceCount > 0 ? (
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
			<FailureNotice failure={failure} />
			<FormMessage success={sent} />
			<p className="m-0 text-xs text-ink-muted">{t("settings:notifications.grouping")}</p>
		</div>
	);
}

interface DeviceListProps {
	subscriptions: PushSubscription[];
	onRemoved: () => Promise<void>;
}

function DeviceList({ subscriptions, onRemoved }: DeviceListProps): VNode {
	const [failure, setFailure] = useState<Failure | null>(null);
	const [removing, setRemoving] = useState<string | null>(null);

	async function onRemove(subscription: PushSubscription): Promise<void> {
		const answer = await confirmAction({
			title: t("settings:notifications.removeTitle", { device: subscription.device }),
			text: t("settings:notifications.removeText"),
			confirmLabel: t("settings:notifications.removeDevice"),
			tone: "danger",
		});
		if (!answer) return;
		setFailure(null);
		setRemoving(subscription.endpoint);
		const result = await push.removeSubscription(subscription.endpoint);
		setRemoving(null);
		if (!result.success) {
			setFailure({ text: result.error ?? "", detail: result.detail });
			return;
		}
		showToast(t("settings:notifications.removed", { device: subscription.device }), "success");
		await onRemoved();
	}

	if (subscriptions.length === 0) return <EmptyState compact title={t("settings:notifications.noDevicesYet")} />;
	return (
		<>
			<List>
				{subscriptions.map((subscription) => (
					<ListRow
						key={subscription.endpoint}
						title={subscription.device}
						meta={
							<span className="flex flex-wrap gap-x-3">
								{subscription.ip ? <span className="font-code">{subscription.ip}</span> : null}
								<time dateTime={subscription.created_at}>{formatDate(subscription.created_at)}</time>
							</span>
						}
						nameActions
						actions={
							<IconButton
								icon="trash"
								tone="danger"
								label={t("common:actions.remove")}
								busy={removing === subscription.endpoint}
								onClick={() => onRemove(subscription)}
							/>
						}
					/>
				))}
			</List>
			<FailureNotice failure={failure} />
		</>
	);
}

export function NotificationsSection(): VNode {
	const [supported, setSupported] = useState(false);
	const [permission, setPermission] = useState<NotificationPermission>("default");
	const [subscribed, setSubscribed] = useState(false);
	const [isLoading, setIsLoading] = useState(true);
	const [serverStatus, setServerStatus] = useState<PushServerStatus | "notBuilt" | null>(null);
	const [statusFailure, setStatusFailure] = useState<string | null>(null);
	const [retrying, setRetrying] = useState(false);

	async function refreshStatus(): Promise<void> {
		try {
			setServerStatus((await push.getPushStatus()) as PushServerStatus | "notBuilt");
			setStatusFailure(null);
		} catch (failure) {
			setStatusFailure(reasonOf(failure));
		}
	}

	async function retry(): Promise<void> {
		setRetrying(true);
		await refreshStatus();
		setRetrying(false);
	}

	async function checkStatus(): Promise<void> {
		const pushSupported = push.isPushSupported();
		setSupported(pushSupported);
		if (pushSupported) {
			setPermission(push.getPermissionState());
			await push.initPushState();
			setSubscribed(push.isSubscribed());
			await refreshStatus();
		}
		setIsLoading(false);
	}

	useEffect(() => {
		checkStatus();
		return onEvent("push.subscriptions", refreshStatus);
	}, []);

	function onSubscribed(next: boolean): void {
		setSubscribed(next);
		setPermission(push.getPermissionState());
	}

	async function onRemoved(): Promise<void> {
		setSubscribed(push.isSubscribed());
		await refreshStatus();
	}

	function renderBody(): VNode | null {
		if (isLoading) return <Loading block />;
		if (isMobileApp()) {
			return (
				<Notice tone="neutral" title={t("settings:notifications.nativeApp")}>
					{t("settings:notifications.nativeAppHint")}
				</Notice>
			);
		}
		if (!supported) {
			return (
				<Notice tone="neutral" title={t("settings:notifications.notSupported")}>
					{t("settings:notifications.trySupportedBrowser")}
				</Notice>
			);
		}
		const notLoaded = statusFailure ? (
			<RetryNotice title={t("settings:notifications.loadFailed")} retrying={retrying} onRetry={() => void retry()}>
				{statusFailure}
			</RetryNotice>
		) : null;
		if (serverStatus === null) return notLoaded;
		if (serverStatus === "notBuilt") {
			return (
				<Notice tone="neutral" title={t("settings:notifications.notConfigured")}>
					<RichText text={t("settings:notifications.featureNotBuiltRich")} />
				</Notice>
			);
		}

		const deviceCount = serverStatus.subscription_count || 0;
		return (
			<>
				{notLoaded}
				{needsInstall() ? (
					<Notice title={t("settings:notifications.installRequired")}>
						<RichText text={t("settings:notifications.safariInstall")} />
					</Notice>
				) : permission === "denied" ? (
					<Notice tone="warn" title={t("settings:notifications.notificationsBlocked")}>
						{t("settings:notifications.blockedExplanation")}
					</Notice>
				) : null}
				<PushRows
					permission={permission}
					subscribed={subscribed}
					onSubscribed={onSubscribed}
					deviceCount={deviceCount}
					onTested={refreshStatus}
				/>
				<Section title={t("settings:notifications.subscribed", { count: deviceCount })}>
					<DeviceList subscriptions={serverStatus.subscriptions ?? []} onRemoved={onRemoved} />
				</Section>
			</>
		);
	}

	return (
		<Page
			scrolls
			width="narrow"
			title={t("settings:notifications.title")}
			subtitle={t("settings:notifications.description")}
		>
			{renderBody()}
		</Page>
	);
}
