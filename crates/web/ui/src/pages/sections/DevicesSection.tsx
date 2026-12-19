// ── Devices section: pair, approve and revoke signed-in devices ──

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { confirmAction } from "../../confirm";
import { useTranslation } from "../../i18n";
import { ApproveDevice } from "../../pairing/ApproveDevice";
import { type DeviceSession, pairingApi } from "../../pairing/api";
import { ConnectDevice } from "../../pairing/ConnectDevice";
import { SectionPage } from "./SectionPage";

const LIST_REFRESH_MS = 5000;

/** `?approve=CODE`, set by the QR code a new device shows. */
function approveCodeFromUrl(): string {
	return new URLSearchParams(window.location.search).get("approve") || "";
}

/** The server writes "2026-12-19 02:35:11", in UTC. */
function UtcTime({ value }: { value: string }): VNode {
	return <time dateTime={`${value.replace(" ", "T")}Z`}>{value}</time>;
}

export function DevicesSection(): VNode {
	const { t } = useTranslation("settings");
	const [devices, setDevices] = useState<DeviceSession[] | null>(null);
	const [error, setError] = useState<string | null>(null);

	function load(): void {
		pairingApi
			.listDevices()
			.then((list) => {
				setDevices(list);
				setError(null);
			})
			.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)));
	}

	// An approved device signs in a moment after the approval, when it next
	// polls, so the list keeps itself current while the section is open.
	useEffect(() => {
		load();
		const timer = setInterval(load, LIST_REFRESH_MS);
		return () => clearInterval(timer);
	}, []);

	function revoke(device: DeviceSession): void {
		const name = device.device_name || t("devices.unnamed");
		confirmAction({
			title: device.current ? t("devices.revokeCurrentConfirm") : t("devices.revokeConfirm", { name }),
			text: device.current ? undefined : t("devices.revokeConfirmText"),
			confirmLabel: t("devices.revoke"),
			tone: "danger",
		}).then((yes) => {
			if (!yes) return;
			pairingApi
				.revokeDevice(device.id)
				.then(() => {
					if (device.current) {
						window.location.href = "/login";
						return;
					}
					load();
				})
				.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)));
		});
	}

	return (
		<SectionPage title={t("devices.title")} subtitle={t("devices.intro")} width="narrow" data-testid="devices-section">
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
								actions={
									<Button variant="danger" size="sm" onClick={() => revoke(device)}>
										{t("devices.revoke")}
									</Button>
								}
							/>
						))}
					</List>
				) : null}
				{error ? <Notice tone="error">{error}</Notice> : null}
			</Section>
		</SectionPage>
	);
}
