// ── Cron and archived views of the session list ─────────────
//
// Cron runs and archived sessions stay out of the everyday list. Two buttons
// under the filters open them; each view has a way back.

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { useTranslation } from "../i18n";
import { keepFocusAfter } from "../pages/chat/keep-focus-after";
import { type Session, type SessionListView, setSessionListView } from "../stores/session-store";
import { textsMatch } from "../text-search";
import { isUnread } from "./SessionSections";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { SearchInput } from "./ui/Input";
import { EmptyState } from "./ui/States";

export const archivedQuery = signal<string>("");

export function isCronSession(session: Session): boolean {
	return (session.key || "").startsWith("cron:");
}

export function matchesArchivedQuery(session: Session, query: string): boolean {
	return textsMatch(query, [session.label, session.preview, session.key]);
}

function openView(view: SessionListView): void {
	archivedQuery.value = "";
	setSessionListView(view);
}

/** From the keyboard: the button that opened the view, or the filters when its last session is gone. */
function backToSessions(view: SessionListView): void {
	const opener = `[data-opens-view="${view}"], .session-filters [aria-checked="true"]`;
	const openers = () => [...document.querySelectorAll<HTMLElement>(opener)];
	void keepFocusAfter(
		() => openView("sessions"),
		() => openers().at(-1),
	);
}

interface SessionViewButtonsProps {
	sessions: Session[];
	activeKey: string;
}

/** Cron badge: unread runs, the ones worth a look. Archived badge: how many there are. */
export function SessionViewButtons({ sessions, activeKey }: SessionViewButtonsProps): VNode | null {
	const { t } = useTranslation("sessions");
	const cron = sessions.filter((session) => isCronSession(session) && !session.archived);
	const unreadCron = cron.filter((session) => isUnread(session, activeKey)).length;
	const archived = sessions.filter((session) => session.archived).length;
	if (cron.length === 0 && archived === 0) return null;
	const cronLabel = unreadCron > 0 ? t("views.cronUnread", { count: unreadCron }) : t("views.cron");
	const archivedLabel = t("views.archivedCount", { count: archived });
	return (
		<div className="session-view-buttons">
			{cron.length > 0 && (
				<Button
					variant="ghost"
					size="sm"
					icon="clock"
					aria-label={cronLabel}
					data-opens-view="cron"
					onClick={() =>
						void keepFocusAfter(
							() => openView("cron"),
							() => document.querySelector<HTMLElement>(".session-view-header button"),
						)
					}
				>
					<span>{t("views.cron")}</span>
					{unreadCron > 0 && (
						<Badge tone="accent" size="sm">
							{unreadCron}
						</Badge>
					)}
				</Button>
			)}
			{archived > 0 && (
				<Button
					variant="ghost"
					size="sm"
					icon="archive"
					aria-label={archivedLabel}
					data-opens-view="archived"
					onClick={() => openView("archived")}
				>
					<span>{t("views.archivedTitle")}</span>
					<span className="session-section-count">{archived}</span>
				</Button>
			)}
		</div>
	);
}

interface SessionViewHeaderProps {
	view: Exclude<SessionListView, "sessions">;
	count: number;
}

export function SessionViewHeader({ view, count }: SessionViewHeaderProps): VNode {
	const { t } = useTranslation("sessions");
	const searchRef = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => {
		if (view === "archived") searchRef.current?.focus();
	}, [view]);
	return (
		<div className="session-view-header">
			<div className="session-view-title-row">
				<IconButton icon="chevron-left" label={t("views.back")} onClick={() => backToSessions(view)} />
				<h2 className="session-view-title">{view === "cron" ? t("views.cronTitle") : t("views.archivedTitle")}</h2>
				<span className="session-view-count">{count}</span>
			</div>
			{view === "archived" && (
				<SearchInput
					ref={searchRef}
					size="sm"
					label={t("views.searchArchived")}
					value={archivedQuery.value}
					onInput={(query) => {
						archivedQuery.value = query;
					}}
					onKeyDown={(event) => {
						if (event.key === "Escape" && !archivedQuery.value) backToSessions(view);
					}}
				/>
			)}
		</div>
	);
}

export function SessionViewEmpty({ view }: { view: Exclude<SessionListView, "sessions"> }): VNode {
	const { t } = useTranslation("sessions");
	const query = archivedQuery.value.trim();
	let text = t("views.noCron");
	if (view === "archived") text = query ? t("views.noArchivedMatch", { query }) : t("views.noArchived");
	return <EmptyState compact title={text} />;
}
