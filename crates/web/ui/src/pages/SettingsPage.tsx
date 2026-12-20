// ── Settings page (Preact + Signals) ───────────────────

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { render } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import * as gon from "../gon";
import { t, useTranslation } from "../i18n";
import { navigate, onOverPageEntry, pushOverPageEntry, registerPrefix } from "../router";
import { routes, settingsPath } from "../routes";
import { learningPendingCount } from "../stores/learning-store";
import { initAgents, teardownAgents } from "./AgentsPage";
import { initChannels, teardownChannels } from "./ChannelsPage";
import { initConnectors, teardownConnectors } from "./ConnectorsPage";
import { initCrons, teardownCrons } from "./CronsPage";
import { initHooks, teardownHooks } from "./HooksPage";
import { initImages, teardownImages } from "./ImagesPage";
import { initLogs, teardownLogs } from "./LogsPage";
import { initMcp, teardownMcp } from "./McpPage";
import { initMonitoring, teardownMonitoring } from "./MetricsPage";
import { initNetworkAudit, teardownNetworkAudit } from "./NetworkAuditPage";
import { initNodes, teardownNodes } from "./NodesPage";
import { initProjects, teardownProjects } from "./ProjectsPage";
import { initProviders, teardownProviders } from "./ProvidersPage";
import { initSkills, teardownSkills } from "./SkillsPage";
import { initTerminal, teardownTerminal } from "./TerminalPage";
import { initWebhooks, teardownWebhooks } from "./WebhooksPage";

// ── Section components (extracted into ./sections/) ──────

import { RichText } from "../components/RichText";
import { StatusDot } from "../components/ui/Badge";
import { ButtonLink } from "../components/ui/Button";
import { PageHeader } from "../components/ui/Card";
import { Icon } from "../components/ui/Icon";
import { IconButton, IconLink } from "../components/ui/IconButton";
import { SearchInput } from "../components/ui/Input";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { EmptyState } from "../components/ui/States";
import { connected } from "../signals";
import {
	activeSection,
	activeSubPath,
	fetchIdentity,
	getContainerRef,
	identity,
	isMobileViewport,
	loading,
	mobileSidebarVisible,
	setContainerRef,
	setMounted,
	setRerenderFn,
} from "./sections/_shared";
import { AppearanceSection } from "./sections/AppearanceSection";
import { ConfigSection, GraphqlSection } from "./sections/ConfigSection";
import { DevicesSection } from "./sections/DevicesSection";
import { EnvironmentSection } from "./sections/EnvironmentSection";
import { FilesSection } from "./sections/FilesSection";
import { IdentitySection } from "./sections/IdentitySection";
import { ImportSection } from "./sections/ImportSection";
import { InstrumentationSection } from "./sections/InstrumentationSection";
import { LearningSection } from "./sections/learning/LearningSection";
import { MemorySection } from "./sections/MemorySection";
import { ModsSection } from "./sections/ModsSection";
import { NotificationsSection } from "./sections/NotificationsSection";
import { OpenAiApiSection } from "./sections/OpenAiApiSection";
import { PhoneSection } from "./sections/PhoneSection";
import { RemoteAccessSection } from "./sections/RemoteAccessSection";
import { SecuritySection } from "./sections/SecuritySection";
import { SshSection } from "./sections/SshSection";
import { ToolsSection } from "./sections/ToolsSection";
import { VaultSection } from "./sections/VaultSection";
import { VoiceSection } from "./sections/VoiceSection";
import {
	bestSection,
	filterSections,
	getVisibleSections,
	hasSection,
	type SectionEntry,
	sectionLabel,
} from "./settings-sections";

// ── Rerender wiring ──────────────────────────────────────────

function rerender(): void {
	const ref = getContainerRef();
	if (ref) render(<SettingsPage />, ref);
}

// ── Sidebar ──────────────────────────────────────────────────

const settingsQuery = signal("");

/** Address of the page on screen. */
let shownPath = "";

/**
 * On a phone the list takes the place of the page, which keeps what was typed in it. The settings also start there,
 * without any page under the list.
 */
function openSectionList(): void {
	pushOverPageEntry();
	// The tabs of a page change its address.
	shownPath = location.pathname;
	mobileSidebarVisible.value = true;
	rerender();
}

function closeSectionList(): void {
	if (onOverPageEntry()) {
		history.back();
		return;
	}
	mobileSidebarVisible.value = false;
	rerender();
}

/** The one bar of a phone: from a page to the list, from the list to the sessions. */
function PhoneBar({ listShown }: { listShown: boolean }): VNode {
	const { t: navT } = useTranslation("settings");
	const chats = routes.chats || "/chats";
	const section = getVisibleSections().find((entry) => entry.id === activeSection.value);
	const title = listShown || !section ? t("common:header.settings") : sectionLabel(section, navT);
	return (
		<div className="settings-phone-bar">
			{listShown ? (
				<IconLink
					icon="chevron-left"
					label={navT("nav.backToChats")}
					href={chats}
					onClick={(event) => followInApp(event, () => navigate(chats))}
				/>
			) : (
				<IconButton icon="chevron-left" label={navT("nav.backToSections")} onClick={openSectionList} />
			)}
			{/* The page has its own title for screen readers. */}
			<span className="settings-phone-bar__title" aria-hidden={listShown ? undefined : true}>
				{title}
			</span>
		</div>
	);
}

function goToSection(id: string): void {
	const isShown = id === activeSection.value && !activeSubPath.value;
	if (isShown && isMobileViewport()) closeSectionList();
	else navigate(settingsPath(id));
}

/** Keeps a plain click on a link in the app; with a modifier key the browser opens a tab. */
function followInApp(event: MouseEvent, go: () => void): void {
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	go();
}

function BackToSessions(): VNode {
	const { t: navT } = useTranslation("settings");
	const path = routes.chats || "/chats";
	return (
		<ButtonLink
			variant="ghost"
			size="sm"
			icon="chat"
			href={path}
			onClick={(event) => followInApp(event, () => navigate(path))}
		>
			{navT("nav.backToChats")}
		</ButtonLink>
	);
}

function SectionLink({ section }: { section: SectionEntry }): VNode {
	const { t: navT } = useTranslation("settings");
	const active = activeSection.value === section.id;
	const link = useRef<HTMLAnchorElement>(null);
	useLayoutEffect(() => {
		if (active) link.current?.scrollIntoView({ block: "nearest" });
	}, [active]);
	return (
		<a
			ref={link}
			href={settingsPath(section.id)}
			className={`settings-nav-item ${active ? "active" : ""}`}
			aria-current={active ? "page" : undefined}
			data-section={section.id}
			onClick={(event) => followInApp(event, () => goToSection(section.id))}
		>
			<Icon name={section.icon} className={active ? "text-lake" : undefined} />
			<span className="flex-1 min-w-0">{sectionLabel(section, navT)}</span>
			{section.id === "learning" && learningPendingCount.value ? (
				<StatusDot tone="accent" label={t("learning:notify.navDot")} />
			) : null}
		</a>
	);
}

function SettingsSidebar(): VNode {
	const { t: navT } = useTranslation("settings");
	const shown = filterSections(getVisibleSections(), settingsQuery.value);
	return (
		<div className="settings-sidebar">
			<div className="settings-sidebar-header">
				{isMobileViewport() ? null : <BackToSessions />}
				<SearchInput
					label={navT("nav.find")}
					value={settingsQuery.value}
					onInput={(query) => {
						settingsQuery.value = query;
					}}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						const found = bestSection(shown, settingsQuery.value);
						if (found) goToSection(found.id);
					}}
				/>
			</div>
			<nav className="settings-sidebar-nav" aria-label={t("common:header.settings")}>
				{shown.length === 0 ? <EmptyState compact title={navT("nav.noMatch")} /> : null}
				{shown.map((item) =>
					item.group === undefined ? (
						<SectionLink key={item.id} section={item} />
					) : (
						<div key={item.group} className="settings-group-label">
							{sectionLabel(item, navT)}
						</div>
					),
				)}
			</nav>
		</div>
	);
}

// ── Page-section init/teardown map ──────────────────────────

interface PageSectionHandler {
	init: (container: HTMLElement, subPath?: string | null) => void;
	teardown: () => void;
}

const pageSectionHandlers: Record<string, PageSectionHandler> = {
	crons: {
		init: (container: HTMLElement) => initCrons(container, null),
		teardown: teardownCrons,
	},
	heartbeat: {
		init: (container: HTMLElement) => initCrons(container, "heartbeat"),
		teardown: teardownCrons,
	},
	webhooks: { init: initWebhooks, teardown: teardownWebhooks },
	providers: { init: initProviders, teardown: teardownProviders },
	channels: { init: initChannels, teardown: teardownChannels },
	connectors: { init: initConnectors, teardown: teardownConnectors },
	mcp: { init: initMcp, teardown: teardownMcp },
	nodes: { init: initNodes, teardown: teardownNodes },
	projects: { init: initProjects, teardown: teardownProjects },
	hooks: { init: initHooks, teardown: teardownHooks },
	skills: { init: initSkills, teardown: teardownSkills },
	agents: { init: initAgents, teardown: teardownAgents },
	terminal: { init: initTerminal, teardown: teardownTerminal },
	sandboxes: { init: initImages, teardown: teardownImages },
	monitoring: { init: initMonitoring, teardown: teardownMonitoring },
	logs: { init: initLogs, teardown: teardownLogs },
	"network-audit": { init: initNetworkAudit, teardown: teardownNetworkAudit },
};

interface PageSectionProps {
	initFn: (container: HTMLElement, subPath?: string) => void;
	teardownFn: (() => void) | null;
	subPath?: string;
}

/** A page with its own init and teardown, in an element of its own. */
function PageSection({ initFn, teardownFn, subPath }: PageSectionProps): VNode {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (ref.current) initFn(ref.current, subPath);
		return () => {
			if (teardownFn) teardownFn();
		};
	}, [initFn, teardownFn, subPath]);
	return <div ref={ref} className="flex-1 flex flex-col min-w-0 overflow-hidden" />;
}

// ── Main layout ──────────────────────────────────────────────

function SettingsPage(): VNode {
	const { t: settingsT } = useTranslation("settings");
	useEffect(() => {
		if (connected.value) fetchIdentity();
	}, [connected.value]);

	// A window made wider leaves the list of a phone.
	const section = activeSection.value || (isMobileViewport() ? "" : DEFAULT_SECTION);
	const subPath = activeSubPath.value;
	const ps = pageSectionHandlers[section];
	const mobile = isMobileViewport();
	const showSidebar = !mobile || mobileSidebarVisible.value;

	return (
		<div className="settings-layout">
			{mobile ? <PhoneBar listShown={showSidebar} /> : null}
			{showSidebar ? <SettingsSidebar /> : null}
			<div className="settings-content-wrap" data-page-named={mobile || undefined} hidden={mobile && showSidebar}>
				{ps ? (
					section === "terminal" && gon.get("terminal_enabled") !== true ? (
						<Page>
							<PageHeader title={settingsT("nav.items.terminal")} />
							<Notice tone="neutral">
								<RichText text={settingsT("terminalPage.disabled")} />
							</Notice>
						</Page>
					) : (
						<PageSection key={`${section}:${subPath}`} initFn={ps.init} teardownFn={ps.teardown} subPath={subPath} />
					)
				) : null}
				{section === "profile" ? <IdentitySection /> : null}
				{section === "appearance" ? <AppearanceSection /> : null}
				{section === "files" ? <FilesSection /> : null}
				{section === "memory" ? <MemorySection /> : null}
				{section === "learning" ? <LearningSection subPath={subPath} /> : null}
				{section === "environment" ? <EnvironmentSection /> : null}
				{section === "tools" ? <ToolsSection /> : null}
				{section === "security" ? <SecuritySection /> : null}
				{section === "devices" ? <DevicesSection /> : null}
				{section === "vault" ? <VaultSection /> : null}
				{section === "ssh" ? <SshSection /> : null}
				{section === "remote-access" ? <RemoteAccessSection /> : null}
				{section === "voice" ? (
					gon.get("voice_enabled") === true ? (
						<VoiceSection />
					) : (
						<Page>
							<PageHeader title={settingsT("nav.items.voice")} />
							<Notice tone="neutral">{settingsT("voice.unavailableBuild")}</Notice>
						</Page>
					)
				) : null}
				{section === "mods" ? <ModsSection /> : null}
				{section === "phone" ? <PhoneSection /> : null}
				{section === "notifications" ? <NotificationsSection /> : null}
				{section === "import" ? <ImportSection /> : null}
				{section === "instrumentation" ? <InstrumentationSection /> : null}
				{section === "graphql" ? <GraphqlSection /> : null}
				{section === "openai-api" ? <OpenAiApiSection /> : null}
				{section === "config" ? <ConfigSection /> : null}
			</div>
		</div>
	);
}

const DEFAULT_SECTION = "profile";

registerPrefix(
	routes.settings!,
	(container: HTMLElement, param?: string | null) => {
		// Only the list of a phone was opened or closed over the page.
		if (getContainerRef() === container && location.pathname === shownPath) {
			mobileSidebarVisible.value = !isMobileViewport() || onOverPageEntry() || !activeSection.value;
			rerender();
			return;
		}
		shownPath = location.pathname;
		setMounted(true);
		setContainerRef(container);
		setRerenderFn(rerender);
		container.style.cssText = "flex-direction:row;padding:0;overflow:hidden;";
		const parts = (param || "").replace(/:/g, "/").split("/").filter(Boolean);
		const requestedSection = parts[0] || "";
		const requestedSectionAlias =
			requestedSection === "tailscale"
				? "remote-access"
				: requestedSection === "identity"
					? "profile"
					: requestedSection;
		const subPath = parts.slice(1).join("/");
		const isValidSection = hasSection(requestedSectionAlias);
		const startsOnList = !requestedSection && isMobileViewport();
		const section = isValidSection ? requestedSectionAlias : startsOnList ? "" : DEFAULT_SECTION;
		activeSection.value = section;
		activeSubPath.value = isValidSection ? subPath : "";
		mobileSidebarVisible.value = !isMobileViewport() || startsOnList;
		if (startsOnList) settingsQuery.value = "";
		else if (!isValidSection || requestedSectionAlias !== requestedSection) {
			history.replaceState(null, "", settingsPath(section));
			shownPath = location.pathname;
		}
		render(<SettingsPage />, container);
		fetchIdentity();
	},
	() => {
		setMounted(false);
		const ref = getContainerRef();
		if (ref) render(null, ref);
		setContainerRef(null);
		identity.value = null;
		loading.value = true;
		activeSection.value = DEFAULT_SECTION;
		activeSubPath.value = "";
		mobileSidebarVisible.value = true;
	},
);
