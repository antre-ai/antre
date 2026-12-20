// ── Channel delivery outcomes ────────────────────────────────
//
// The gateway reports every outbox outcome on the `delivery` topic. Only a
// reply that could not be delivered needs the user's attention.

import { channelLabel } from "./channel-utils";
import { t } from "./i18n";
import { reasonOf } from "./refusal";
import type { DeliveryPayload } from "./types/ws-events";
import { showToast } from "./ui";

/** Show a toast when a channel reply is lost for good. Returns whether one was shown. */
export function handleDeliveryEvent(payload: DeliveryPayload): boolean {
	if (payload.state !== "failed") return false;
	showToast(
		t("chat:delivery.failed", {
			channel: payload.channelType ? channelLabel(payload.channelType) : t("chat:delivery.unknownChannel"),
			error: reasonOf(payload.error),
		}),
		"error",
	);
	return true;
}
