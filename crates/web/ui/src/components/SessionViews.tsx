// ── Cron and archived views of the session list ─────────────
//
// Cron runs and archived sessions stay out of the everyday list. Two icon
// buttons next to the filters open them; each view has a way back.

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useTranslation } from "../i18n";
import { type Session, type SessionListView, setSessionListView } from "../stores/session-store";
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
	const needle = query.trim().toLowerCase();
	if (!needle) return true;
	return [session.label, session.preview, session.key].some((text) => (text || "").toLowerCase().includes(needle));
}

function openView(view: SessionListView): void {
	archivedQuery.value = "";
	setSessionListView(view);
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
			{unreadCron > 0 ? (
				<Button
					variant="ghost"
					size="sm"
					icon="clock"
					aria-label={cronLabel}
					title={cronLabel}
					onClick={() => openView("cron")}
				>
					<Badge tone="accent" size="sm">
						{unreadCron}
					</Badge>
				</Button>
			) : cron.length > 0 ? (
				<IconButton icon="clock" label={cronLabel} onClick={() => openView("cron")} />
			) : null}
			{archived > 0 && (
				<Button
					variant="ghost"
					size="sm"
					icon="archive"
					aria-label={archivedLabel}
					title={archivedLabel}
					onClick={() => openView("archived")}
				>
					{archived}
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
	useEffect(() => {
		if (view === "archived") searchRef.current?.focus();
	}, [view]);
	return (
		<div className="session-view-header">
			<div className="session-view-title-row">
				<IconButton icon="chevron-left" label={t("views.back")} onClick={() => openView("sessions")} />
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
						if (event.key === "Escape" && !archivedQuery.value) openView("sessions");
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
	if (view === "archived") text = query ? t("views.noArchivedMatch") : t("views.noArchived");
	return <EmptyState compact title={text} />;
}
