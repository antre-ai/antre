// The address under which a service on the internet can call this server.

import type { TailscaleStatus } from "../ChannelsPage";

/** Ways to get one for a machine that has none, for the `ngrok` and `cf` tags of the texts. */
export const TUNNEL_LINKS = {
	ngrok: "https://ngrok.com/",
	cf: "https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/",
};

/** Null when this server is built without Tailscale, or does not answer. */
export async function fetchTailscaleStatus(): Promise<TailscaleStatus | null> {
	try {
		const answer = await fetch("/api/tailscale/status");
		return answer.ok ? await answer.json() : null;
	} catch {
		return null;
	}
}

/** The address that Tailscale Funnel opens to the internet, or nothing while it is off. */
export function funnelAddress(status: TailscaleStatus | null): string {
	return (status?.mode === "funnel" && status.url?.replace(/\/$/, "")) || "";
}
