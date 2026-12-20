// ── This app: the server it shows, and its version ───────────
//
// Only in the desktop and mobile apps. The list of servers is a page of the
// app, which no page of a server can read or change: the links lead there.

import type { VNode } from "preact";
import { Badge } from "../../components/ui/Badge";
import { ButtonLink } from "../../components/ui/Button";
import { List, ListRow } from "../../components/ui/List";
import { Page } from "../../components/ui/Page";
import * as gon from "../../gon";
import { useTranslation } from "../../i18n";
import { nativeApp } from "../../native-app";
import { routes } from "../../routes";
import { connected } from "../../signals";

/** The address of the server, with the path it is served under. */
function serverAddress(): string {
	const base = (routes.settings ?? "/settings").replace(/\/settings$/, "");
	return `${location.origin}${base}`;
}

export function AppSection(): VNode | null {
	const { t } = useTranslation("settings");
	const app = nativeApp();
	if (!app?.serversUrl) return null;
	const serverVersion = gon.get("version");
	const isSame = !!app.version && app.version === serverVersion;
	return (
		<Page scrolls width="narrow" title={t("nav.items.app")}>
			<List label={t("app.server")}>
				<ListRow
					leading="server"
					title={location.hostname}
					meta={serverAddress()}
					badges={
						connected.value ? (
							<Badge tone="ok">{t("app.connected")}</Badge>
						) : (
							<Badge tone="warn">{t("app.offline")}</Badge>
						)
					}
					actions={
						<ButtonLink size="sm" href={app.serversUrl}>
							{t("app.change")}
						</ButtonLink>
					}
				/>
				{app.version ? (
					<ListRow
						leading={app.platform === "ios" || app.platform === "android" ? "smartphone" : "monitor"}
						title={t("app.version")}
						meta={
							isSame
								? t("app.sameVersion", { version: app.version })
								: t("app.otherVersion", { version: app.version, server: serverVersion ?? "" })
						}
					/>
				) : null}
			</List>
			<div className="flex flex-col items-start gap-2">
				<ButtonLink variant="danger" icon="logout" href={`${app.serversUrl}&forget`}>
					{t("app.forget")}
				</ButtonLink>
				<p className="text-sm text-ink-muted">{t("app.forgetHint")}</p>
			</div>
		</Page>
	);
}
