import { t } from "../i18n";
import type { RpcResponse } from "../types";

type Refused = Pick<RpcResponse, "error"> | null | undefined;

/** The reason of the server: the text of an error code would not say which account, key or model is wrong. */
export function refusalReason(res: Refused): string {
	return res?.error?.serverMessage || res?.error?.message || "";
}

export function refusalText(res: Refused, fallback: string): string {
	return refusalReason(res) || t(fallback);
}
