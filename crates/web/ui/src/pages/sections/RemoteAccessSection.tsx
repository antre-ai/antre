// ── Remote access section ────────────────────────────────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { Page } from "../../components/ui/Page";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { settingsPath } from "../../routes";
import { NetbirdCard } from "./remote/NetbirdCard";
import { modeLabel } from "./remote/RemoteParts";
import {
	type RemoteMode,
	useAuthReady,
	useCloudflare,
	useNetbird,
	useNgrok,
	useTailscale,
} from "./remote/remote-status";
import { TailscaleCard } from "./remote/TailscaleCard";
import { CloudflareCard, NgrokCard } from "./remote/TunnelCard";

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
	const tailscale = useTailscale();
	const netbird = useNetbird();
	const ngrok = useNgrok();
	const cloudflare = useCloudflare();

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
		<Page scrolls title={t("settings:nav.items.remote-access")} subtitle={t("settings:remote.intro")} width="narrow">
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
		</Page>
	);
}
