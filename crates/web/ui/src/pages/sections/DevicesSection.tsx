// ── Devices section: pair, approve and revoke signed-in devices ──

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge, EmptyState, ListItem, Loading } from "../../components/forms";
import { confirmAction } from "../../confirm";
import { useTranslation } from "../../i18n";
import { ApproveDevice } from "../../pairing/ApproveDevice";
import { type DeviceSession, pairingApi } from "../../pairing/api";
import { ConnectDevice } from "../../pairing/ConnectDevice";

const LIST_REFRESH_MS = 5000;

/** `?approve=CODE`, set by the QR code a new device shows. */
function approveCodeFromUrl(): string {
	return new URLSearchParams(window.location.search).get("approve") || "";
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
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-5 overflow-y-auto" data-testid="devices-section">
			<div className="flex flex-col gap-1">
				<h2 className="text-lg font-medium text-[var(--text-strong)]">{t("devices.title")}</h2>
				<p className="text-xs text-[var(--muted)] leading-relaxed max-w-[760px]" style={{ margin: 0 }}>
					{t("devices.intro")}
				</p>
			</div>
			<ConnectDevice onConnected={load} />
			<ApproveDevice initialCode={approveCodeFromUrl()} onApproved={load} />
			<div className="flex flex-col gap-2">
				<h3 className="text-sm font-medium text-[var(--text-strong)]">{t("devices.signedInTitle")}</h3>
				{devices === null && !error ? <Loading /> : null}
				{devices && devices.length === 0 ? <EmptyState message={t("devices.none")} /> : null}
				{devices && devices.length > 0 ? (
					<div className="flex flex-col gap-1.5 max-w-[760px]" data-testid="device-list">
						{devices.map((device) => (
							<ListItem
								key={device.id}
								name={device.device_name || t("devices.unnamed")}
								badges={[
									...(device.device_kind ? [<Badge key="kind" label={t(`devices.kind.${device.device_kind}`)} />] : []),
									...(device.current
										? [<Badge key="current" label={t("devices.thisDevice")} variant="configured" />]
										: []),
								]}
								meta={
									<span>
										{t("devices.signedIn")} <time dateTime={`${device.created_at}Z`}>{device.created_at}</time>
										{device.last_seen_at ? (
											<>
												{" · "}
												{t("devices.lastSeen")} <time dateTime={`${device.last_seen_at}Z`}>{device.last_seen_at}</time>
											</>
										) : null}
									</span>
								}
								actions={
									<button
										type="button"
										className="provider-btn provider-btn-sm provider-btn-danger"
										onClick={() => revoke(device)}
									>
										{t("devices.revoke")}
									</button>
								}
							/>
						))}
					</div>
				) : null}
				{error ? <p className="text-xs text-[var(--error)]">{error}</p> : null}
			</div>
		</div>
	);
}
