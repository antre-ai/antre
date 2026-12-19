// ── Router ──────────────────────────────────────────────────

import { signal } from "@preact/signals";
import { cancelQuestions } from "./confirm";
import { sendRpc } from "./helpers";
import { routes, settingsPath } from "./routes";
import * as S from "./state";

interface PageEntry {
	init: (container: HTMLElement, param?: string | null) => void;
	teardown: () => void;
}

interface PrefixRoute {
	prefix: string;
	init: (container: HTMLElement, param?: string | null) => void;
	teardown: () => void;
}

interface RouteMatch {
	page: PageEntry | null;
	matchedPrefix: string | null;
	param: string | null;
}

const pages: Record<string, PageEntry> = {};
const prefixRoutes: PrefixRoute[] = [];
export let currentPage: string | null = null;
export let currentPrefix: string | null = null;
/** True while a chat session is the page on screen. */
export const chatPageOpen = signal(false);

export function sessionPath(key: string): string {
	return `/chats/${key.replace(/:/g, "/")}`;
}
const pageContent = S.$("pageContent")!;
const sessionsPanel = S.$("sessionsPanel")!;

export function registerPage(
	path: string,
	init: (container: HTMLElement, param?: string | null) => void,
	teardown?: () => void,
): void {
	pages[path] = {
		init: init,
		teardown:
			teardown ||
			(() => {
				/* noop */
			}),
	};
}

export function registerPrefix(
	prefix: string,
	init: (container: HTMLElement, param?: string | null) => void,
	teardown?: () => void,
): void {
	prefixRoutes.push({
		prefix: prefix,
		init: init,
		teardown:
			teardown ||
			(() => {
				/* noop */
			}),
	});
}

/** The old address of a page that is now a section of the settings. What follows it, such as a tab, is kept. */
export function registerMovedPage(prefix: string, section: string): void {
	registerPrefix(prefix, (_container, param) => {
		const path = settingsPath([section, ...(param ? param.split(":") : [])].join("/"));
		history.replaceState(null, "", path);
		mount(path);
	});
}

interface EntryState {
	/** Whether the entry is for something opened over the page. */
	overPage?: boolean;
}

/**
 * Gives a history entry to something opened over the page, so that the back gesture closes it. The next
 * navigation takes the place of that entry.
 */
export function pushOverPageEntry(): void {
	if (onOverPageEntry()) return;
	const state: EntryState = { overPage: true };
	history.pushState(state, "", location.pathname);
}

export function onOverPageEntry(): boolean {
	return (history.state as EntryState | null)?.overPage === true;
}

export function navigate(path: string): void {
	if (path === currentPage) return;
	if (onOverPageEntry()) history.replaceState(null, "", path);
	else history.pushState(null, "", path);
	mount(path);
	cancelQuestions();
}

function teardownCurrentPage(): void {
	if (!currentPage) return;
	if (pages[currentPage]) {
		pages[currentPage].teardown();
	} else if (currentPrefix) {
		const prevPR = prefixRoutes.find((r) => r.prefix === currentPrefix);
		if (prevPR) prevPR.teardown();
	}
}

function findPageRoute(path: string): RouteMatch {
	const page = pages[path];
	if (page) return { page: page, matchedPrefix: null, param: null };
	for (const pr of prefixRoutes) {
		if (path === pr.prefix || path.indexOf(`${pr.prefix}/`) === 0) {
			const suffix = path.substring(pr.prefix.length + 1);
			const param = suffix ? decodeURIComponent(suffix.replace(/\//g, ":")) : null;
			return { page: pr, matchedPrefix: pr.prefix, param: param };
		}
	}
	return { page: pages["/"] || null, matchedPrefix: null, param: null };
}

export function mount(path: string): void {
	const route = findPageRoute(path);
	const page = route.page;
	const samePrefixNav = route.matchedPrefix && route.matchedPrefix === currentPrefix;

	if (!samePrefixNav) {
		teardownCurrentPage();
		pageContent.textContent = "";
		pageContent.style.cssText = "";
	}

	currentPage = path;
	currentPrefix = route.matchedPrefix;

	// Show sessions panel on chat pages
	const onChatPage = route.matchedPrefix === routes.chats || path === routes.chats;
	chatPageOpen.value = onChatPage;
	sessionsPanel.classList.toggle("hidden", !onChatPage);
	document.body.classList.toggle("on-chat-page", onChatPage);

	// Opening the logs page marks the new entries as seen on the server
	if (S.connected && path === routes.logs) sendRpc("logs.ack", {});

	if (page) page.init(pageContent, route.param);
}

window.addEventListener("popstate", () => {
	mount(location.pathname);
	cancelQuestions();
});

const titleLink = document.getElementById("titleLink");
if (titleLink) {
	titleLink.addEventListener("click", (e: Event) => {
		e.preventDefault();
		navigate(routes.chats || "/chats");
	});
}
