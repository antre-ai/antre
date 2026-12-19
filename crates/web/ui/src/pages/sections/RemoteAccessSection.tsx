// ── Remote access section ────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { settingsPath } from "../../routes";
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

/** False when nothing asks visitors who they are: they get the setup page. Null until it is known. */
function useAuthReady(): boolean | null {
	const [ready, setReady] = useState<boolean | null>(null);
	useEffect(() => {
		fetch("/api/auth/status")
			.then((response) => (response.ok ? response.json() : null))
			.then((auth: { auth_disabled?: boolean; setup_complete?: boolean } | null) => {
				setReady(auth !== null && !auth.auth_disabled && auth.setup_complete === true);
			})
			.catch(() => setReady(false));
	}, []);
	return ready;
}

function NoSignInNotice({ exposed }: { exposed: boolean }): VNode {
	return (
		<Notice
			tone={exposed ? "warn" : "info"}
			title={t("settings:remote.noSignIn")}
			actions={
				<Button size="sm" onClick={() => navigate(settingsPath("security"))}>
					{t("common:banners.setupAuthentication")}
				</Button>
			}
		>
			{exposed ? t("settings:remote.noSignInExposed") : t("settings:remote.noSignInYet")}
		</Notice>
	);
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

	const exposed =
		tailscale.mode !== "off" ||
		netbird.mode !== "off" ||
		ngrok.status?.enabled === true ||
		cloudflare.status?.enabled === true;
	const on = t("settings:remote.tabOn");
	const cards: Record<ProviderId, () => VNode> = {
		tailscale: () => <TailscaleCard tailscale={tailscale} />,
		netbird: () => <NetbirdCard netbird={netbird} />,
		ngrok: () => <NgrokCard tunnel={ngrok} />,
		cloudflare: () => <CloudflareCard tunnel={cloudflare} />,
	};

	return (
		<SectionPage title={t("settings:nav.items.remote-access")} subtitle={t("settings:remote.intro")} width="narrow">
			{authReady === false ? <NoSignInNotice exposed={exposed} /> : null}
			<TabBar
				label={t("settings:nav.items.remote-access")}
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
