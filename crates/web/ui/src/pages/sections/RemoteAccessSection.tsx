// ── Remote access section ────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { t } from "../../i18n";
import { NetbirdCard } from "./remote/NetbirdCard";
import { modeLabel } from "./remote/RemoteParts";
import { type NetbirdStatus, type RemoteMode, type TailscaleStatus, useMesh, useTunnel } from "./remote/remote-status";
import { TailscaleCard } from "./remote/TailscaleCard";
import { CloudflareCard, NgrokCard } from "./remote/TunnelCard";
import { SectionPage } from "./SectionPage";

/** Clone a hidden element from index.html by ID. */
export function cloneHidden(id: string): HTMLElement | null {
	const el = document.getElementById(id);
	if (!el) return null;
	const clone = el.cloneNode(true) as HTMLElement;
	clone.removeAttribute("id");
	clone.style.display = "";
	return clone;
}

type ProviderId = "tailscale" | "netbird" | "ngrok" | "cloudflare";

/** True when visitors have to sign in: without a password, anyone who finds the address gets the setup page. */
function useAuthReady(): boolean {
	const [ready, setReady] = useState(false);
	useEffect(() => {
		fetch("/api/auth/status")
			.then((response) => (response.ok ? response.json() : null))
			.then((auth: { auth_disabled?: boolean; has_password?: boolean } | null) => {
				if (auth) setReady(!auth.auth_disabled && auth.has_password === true);
			})
			.catch(() => {
				/* the warnings stay: better one too many */
			});
	}, []);
	return ready;
}

function activeMode(mode: RemoteMode): string | undefined {
	return mode === "off" ? undefined : modeLabel(mode);
}

export function RemoteAccessSection(): VNode {
	const [active, setActive] = useState<ProviderId>("tailscale");
	const authReady = useAuthReady();
	const tailscale = useMesh<TailscaleStatus>("tailscale", {
		notBuilt: t("settings:tailscale.featureNotEnabled"),
		failed: t("onboarding:remote.tailscaleFailed"),
	});
	const netbird = useMesh<NetbirdStatus>("netbird", {
		notBuilt: t("settings:remote.netbirdNotEnabled"),
		failed: t("onboarding:remote.netbirdFailed"),
	});
	const ngrok = useTunnel({
		path: "ngrok",
		tokenField: "authtoken",
		hostField: "domain",
		notBuilt: t("settings:remote.ngrokNotEnabled"),
		failed: t("onboarding:remote.ngrokFailed"),
	});
	const cloudflare = useTunnel({
		path: "cloudflare-tunnel",
		tokenField: "token",
		hostField: "hostname",
		notBuilt: t("settings:remote.cfNotEnabled"),
		failed: t("onboarding:remote.cloudflareFailed"),
	});

	const on = t("settings:remote.tabOn");
	const cards: Record<ProviderId, () => VNode> = {
		tailscale: () => <TailscaleCard tailscale={tailscale} authReady={authReady} />,
		netbird: () => <NetbirdCard netbird={netbird} authReady={authReady} />,
		ngrok: () => <NgrokCard tunnel={ngrok} authReady={authReady} />,
		cloudflare: () => <CloudflareCard tunnel={cloudflare} authReady={authReady} />,
	};

	return (
		<SectionPage title={t("onboarding:remote.title")} subtitle={t("settings:remote.intro")} width="narrow">
			<TabBar
				label={t("onboarding:remote.title")}
				idBase="remote"
				tabs={[
					{ id: "tailscale", label: t("settings:tailscale.title"), count: activeMode(tailscale.mode) },
					{ id: "netbird", label: "NetBird", count: activeMode(netbird.mode) },
					{ id: "ngrok", label: "ngrok", count: ngrok.status?.enabled ? on : undefined },
					{ id: "cloudflare", label: "Cloudflare", count: cloudflare.status?.enabled ? on : undefined },
				]}
				active={active}
				onChange={setActive}
			/>
			<TabPanel key={active} idBase="remote" tab={active}>
				{cards[active]()}
			</TabPanel>
		</SectionPage>
	);
}
