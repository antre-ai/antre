// ── Cron and archived views of the session list ─────────────
//
// Cron runs and archived sessions stay out of the everyday list. Two icon
// buttons next to the filters open them; each view has a way back.

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useTranslation } from "../i18n";
import { type Session, type SessionListView, setSessionListView } from "../stores/session-store";
import { targetValue } from "../typed-events";
import { isUnread } from "./SessionSections";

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
	return (
		<div className="session-view-buttons">
			{cron.length > 0 && (
				<button
					type="button"
					className="session-view-btn"
					aria-label={cronLabel}
					title={cronLabel}
					onClick={() => openView("cron")}
				>
					<span className="icon icon-sm icon-cron" aria-hidden="true" />
					{unreadCron > 0 && (
						<span className="session-view-badge" aria-hidden="true">
							{unreadCron}
						</span>
					)}
				</button>
			)}
			{archived > 0 && (
				<button
					type="button"
					className="session-view-btn"
					aria-label={t("views.archivedCount", { count: archived })}
					title={t("views.archivedCount", { count: archived })}
					onClick={() => openView("archived")}
				>
					<span className="icon icon-sm icon-archive" aria-hidden="true" />
					<span className="session-view-count" aria-hidden="true">
						{archived}
					</span>
				</button>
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
				<button
					type="button"
					className="session-view-back"
					aria-label={t("views.back")}
					title={t("views.back")}
					onClick={() => openView("sessions")}
				>
					<span className="icon icon-sm icon-chevron-right" aria-hidden="true" />
				</button>
				<h2 className="session-view-title">{view === "cron" ? t("views.cronTitle") : t("views.archivedTitle")}</h2>
				<span className="session-view-count">{count}</span>
			</div>
			{view === "archived" && (
				<input
					ref={searchRef}
					type="search"
					className="session-view-search"
					placeholder={t("views.searchArchived")}
					aria-label={t("views.searchArchived")}
					value={archivedQuery.value}
					onInput={(e) => {
						archivedQuery.value = targetValue(e);
					}}
					onKeyDown={(e) => {
						if (e.key === "Escape" && !archivedQuery.value) openView("sessions");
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
	return <p className="session-view-empty">{text}</p>;
}
