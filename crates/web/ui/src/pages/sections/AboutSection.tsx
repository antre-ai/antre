// ── About: the version, and where to read and ask ────────────

import type { VNode } from "preact";
import { Badge } from "../../components/ui/Badge";
import { Card } from "../../components/ui/Card";
import type { IconName } from "../../components/ui/Icon";
import { Icon } from "../../components/ui/Icon";
import { List, ListRow } from "../../components/ui/List";
import { Page } from "../../components/ui/Page";
import * as gon from "../../gon";
import { useTranslation } from "../../i18n";

const PROJECT = "https://github.com/antre-ai/antre";

const LINKS: Array<{ id: string; icon: IconName; href: string }> = [
	{ id: "releases", icon: "scroll", href: `${PROJECT}/releases` },
	{ id: "docs", icon: "book", href: "https://antre-ai.github.io/docs/" },
	{ id: "issue", icon: "warn", href: `${PROJECT}/issues/new/choose` },
	{ id: "discussions", icon: "chat", href: `${PROJECT}/discussions` },
];

export function AboutSection(): VNode {
	const { t } = useTranslation("settings");
	const update = gon.get("update");
	return (
		<Page scrolls width="narrow" title={t("nav.items.about")}>
			<Card>
				<div className="flex items-center gap-4">
					<Icon name="mark" size="xl" className="text-ink-strong" />
					<div className="min-w-0 flex-1">
						<div className="settings-about__name">Antre</div>
						<div className="text-sm text-ink-muted">{t("about.version", { version: gon.get("version") ?? "" })}</div>
					</div>
					{update?.available ? (
						<Badge tone="info">
							{update.latest_version ? t("about.updateTo", { version: update.latest_version }) : t("about.update")}
						</Badge>
					) : null}
				</div>
			</Card>
			<List label={t("about.links")}>
				{LINKS.map(({ id, icon, href }) => (
					<ListRow key={id} leading={icon} title={t(`about.${id}`)} meta={t(`about.${id}Hint`)} href={href} />
				))}
			</List>
		</Page>
	);
}
