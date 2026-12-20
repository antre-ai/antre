// ── Devices section: pair, approve and revoke signed-in devices ──

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { RetryNotice, RowFailure } from "../../components/ui/Failures";
import { List, ListRow } from "../../components/ui/List";
import { Page, Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { useTranslation } from "../../i18n";
import { ApproveDevice } from "../../pairing/ApproveDevice";
import { type DeviceSession, pairingApi } from "../../pairing/api";
import { ConnectDevice } from "../../pairing/ConnectDevice";
import { reasonOf, withReason } from "../../refusal";
import { UtcTime } from "./UtcTime";

const LIST_REFRESH_MS = 5000;

/** `?approve=CODE`, set by the QR code a new device shows. */
function approveCodeFromUrl(): string {
	return new URLSearchParams(window.location.search).get("approve") || "";
}

export function DevicesSection(): VNode {
	const { t } = useTranslation("settings");
	const [devices, setDevices] = useState<DeviceSession[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [retrying, setRetrying] = useState(false);
	/** Kept apart from `error`, which the next reading of the list clears. */
	const [refused, setRefused] = useState<{ id: string; reason: string } | null>(null);

	function load(): Promise<void> {
		return pairingApi
			.listDevices()
			.then((list) => {
				setDevices(list);
				setError(null);
			})
			.catch((failure: unknown) => setError(reasonOf(failure)));
	}

	async function retry(): Promise<void> {
		setRetrying(true);
		await load();
		setRetrying(false);
	}

	// An approved device signs in a moment after the approval, when it next
	// polls, so the list keeps itself current while the section is open.
	useEffect(() => {
		void load();
		const timer = setInterval(load, LIST_REFRESH_MS);
		return () => clearInterval(timer);
	}, []);

	async function revoke(device: DeviceSession): Promise<void> {
		const name = device.device_name || t("devices.unnamed");
		const answer = await confirmAction({
			title: device.current ? t("devices.revokeCurrentConfirm") : t("devices.revokeConfirm", { name }),
			text: device.current ? undefined : t("devices.revokeConfirmText"),
			confirmLabel: t("devices.revoke"),
			tone: "danger",
		});
		if (!answer) return;
		setRefused(null);
		try {
			await pairingApi.revokeDevice(device.id);
		} catch (failure) {
			setRefused({ id: device.id, reason: withReason(t("devices.revokeFailed", { name }), failure) });
			return;
		}
		if (device.current) {
			window.location.href = "/login";
			return;
		}
		setDevices((current) => current?.filter((other) => other.id !== device.id) ?? null);
		await load();
	}

	return (
		<Page scrolls title={t("devices.title")} subtitle={t("devices.intro")} width="narrow" data-testid="devices-section">
			<ConnectDevice onConnected={load} />
			<ApproveDevice initialCode={approveCodeFromUrl()} onApproved={load} />
			<Section title={t("devices.signedInTitle")}>
				{devices === null && !error ? <Loading /> : null}
				{devices && devices.length === 0 ? <EmptyState compact title={t("devices.none")} /> : null}
				{devices && devices.length > 0 ? (
					<List label={t("devices.signedInTitle")} data-testid="device-list">
						{devices.map((device) => (
							<ListRow
								key={device.id}
								title={device.device_name || t("devices.unnamed")}
								badges={
									<>
										{device.device_kind ? <Badge size="sm">{t(`devices.kind.${device.device_kind}`)}</Badge> : null}
										{device.current ? (
											<Badge size="sm" tone="ok">
												{t("devices.thisDevice")}
											</Badge>
										) : null}
									</>
								}
								meta={
									<>
										{t("devices.signedIn")} <UtcTime value={device.created_at} />
										{device.last_seen_at ? (
											<>
												{" · "}
												{t("devices.lastSeen")} <UtcTime value={device.last_seen_at} />
											</>
										) : null}
									</>
								}
								nameActions
								actions={
									<Button variant="danger" size="sm" onClick={() => void revoke(device)}>
										{t("devices.revoke")}
									</Button>
								}
								error={refused?.id === device.id ? <RowFailure>{refused.reason}</RowFailure> : null}
							/>
						))}
					</List>
				) : null}
				{error ? (
					<RetryNotice title={t("devices.loadFailed")} retrying={retrying} onRetry={() => void retry()}>
						{error}
					</RetryNotice>
				) : null}
			</Section>
		</Page>
	);
}
