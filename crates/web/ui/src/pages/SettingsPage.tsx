// ── Settings page (Preact + Signals) ───────────────────

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { Fragment, render } from "preact";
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
import { useUniqueId } from "../components/ui/hooks";
import { Icon, type IconName } from "../components/ui/Icon";
import { IconButton, IconLink } from "../components/ui/IconButton";
import { SearchInput } from "../components/ui/Input";
import { Notice } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { EmptyState } from "../components/ui/States";
import { TabBar } from "../components/ui/Tabs";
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
import { AboutSection } from "./sections/AboutSection";
import { AppearanceSection } from "./sections/AppearanceSection";
import { AppSection } from "./sections/AppSection";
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
	categoryAt,
	categoryHint,
	categoryLabel,
	categoryOf,
	findSections,
	hasSection,
	type SectionCategory,
	type SectionEntry,
	sectionLabel,
	visibleCategories,
	visibleGroups,
	visibleSections,
} from "./settings-sections";

// ── Rerender wiring ──────────────────────────────────────────

function rerender(): void {
	const ref = getContainerRef();
	if (ref) render(<SettingsPage />, ref);
}

// ── Sidebar ──────────────────────────────────────────────────

const settingsQuery = signal("");

/** On a phone, the category whose sections are listed; none while the list of all the categories is shown. */
const openCategory = signal<string | null>(null);

/** Address of the page on screen. */
let shownPath = "";

/** A category with several sections. */
function severalIn(category: SectionCategory | undefined): SectionCategory | undefined {
	return category && category.sections.length > 1 ? category : undefined;
}

/**
 * On a phone the list takes the place of the page, which keeps what was typed in it. The settings also start there,
 * without any page under the list.
 */
function openSectionList(): void {
	pushOverPageEntry();
	// The tabs of a page change its address.
	shownPath = location.pathname;
	showSectionList();
}

function showSectionList(): void {
	openCategory.value = severalIn(categoryOf(activeSection.value))?.id ?? null;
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

/** From the sections of a category to the categories. */
function leaveCategory(): void {
	if (activeSection.value) openCategory.value = null;
	else navigate(routes.settings || "/settings");
}

/** The one bar of a phone: from a page to its category, then to all of them, then to the sessions. */
function PhoneBar({ listShown }: { listShown: boolean }): VNode {
	const { t: navT } = useTranslation("settings");
	const chats = routes.chats || "/chats";
	const section = visibleSections().find((entry) => entry.id === activeSection.value);
	const category = listShown
		? visibleCategories().find(({ id }) => id === openCategory.value)
		: severalIn(categoryOf(activeSection.value));
	const listName = category ? categoryLabel(category, navT) : t("common:header.settings");
	const back = navT("nav.backToSections");
	return (
		<div className="settings-phone-bar">
			{listShown && !category ? (
				<IconLink
					icon="chevron-left"
					label={navT("nav.backToChats")}
					href={chats}
					onClick={(event) => followInApp(event, () => navigate(chats))}
				/>
			) : listShown ? (
				<IconButton icon="chevron-left" label={back} onClick={leaveCategory} />
			) : (
				<IconButton
					icon="chevron-left"
					label={category ? navT("nav.backTo", { name: listName }) : back}
					onClick={openSectionList}
				/>
			)}
			{/* The page has its own title for screen readers. */}
			<span className="settings-phone-bar__title" aria-hidden={listShown ? undefined : true}>
				{listShown || !section ? listName : sectionLabel(section, navT)}
			</span>
		</div>
	);
}

function goToSection(id: string): void {
	const isShown = id === activeSection.value && !activeSubPath.value;
	if (isShown && isMobileViewport()) closeSectionList();
	else navigate(settingsPath(id));
}

/** A phone lists its sections first; elsewhere they are tabs, over the first one. */
function goToCategory(category: SectionCategory): void {
	const several = severalIn(category);
	if (!(several && isMobileViewport())) goToSection(category.sections[0].id);
	// The page under the list keeps what was typed in it.
	else if (activeSection.value) openCategory.value = several.id;
	else navigate(settingsPath(several.id));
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
			icon="chevron-left"
			href={path}
			onClick={(event) => followInApp(event, () => navigate(path))}
		>
			{navT("nav.backToChats")}
		</ButtonLink>
	);
}

interface NavLinkProps {
	href: string;
	icon: IconName;
	name: string;
	/** Where it is, or what is in it. */
	hint?: string;
	active: boolean;
	/** The sections it leads to. */
	sections: SectionEntry[];
	onFollow: () => void;
}

function NavLink({ href, icon, name, hint, active, sections, onFollow }: NavLinkProps): VNode {
	const link = useRef<HTMLAnchorElement>(null);
	useLayoutEffect(() => {
		if (active) link.current?.scrollIntoView({ block: "nearest" });
	}, [active]);
	const hintId = useUniqueId();
	const waits = !!learningPendingCount.value && sections.some(({ id }) => id === "learning");
	return (
		<a
			ref={link}
			href={href}
			className={`settings-nav-item ${active ? "active" : ""}`}
			aria-current={active ? "page" : undefined}
			aria-describedby={hint ? hintId : undefined}
			data-sections={sections.map(({ id }) => id).join(" ")}
			onClick={(event) => followInApp(event, onFollow)}
		>
			<Icon name={icon} className={active ? "text-lake" : undefined} />
			<span className="settings-nav-item__text">
				<span className="settings-nav-item__name">{name}</span>
				{hint ? (
					<span id={hintId} className="settings-nav-item__hint" aria-hidden="true">
						{hint}
					</span>
				) : null}
			</span>
			{waits ? <StatusDot tone="accent" label={t("learning:notify.navDot")} /> : null}
			{isMobileViewport() ? <Icon name="chevron-right" size="sm" className="text-ink-muted" /> : null}
		</a>
	);
}

function SectionLink({ section, hint }: { section: SectionEntry; hint?: string }): VNode {
	const { t: navT } = useTranslation("settings");
	return (
		<NavLink
			href={settingsPath(section.id)}
			icon={section.icon}
			name={sectionLabel(section, navT)}
			hint={hint}
			active={activeSection.value === section.id}
			sections={[section]}
			onFollow={() => goToSection(section.id)}
		/>
	);
}

function CategoryLink({ category }: { category: SectionCategory }): VNode {
	const { t: navT } = useTranslation("settings");
	return (
		<NavLink
			href={settingsPath(category.sections.length > 1 ? category.id : category.sections[0].id)}
			icon={category.icon}
			name={categoryLabel(category, navT)}
			hint={isMobileViewport() ? categoryHint(category, navT) : undefined}
			active={category.sections.some(({ id }) => id === activeSection.value)}
			sections={category.sections}
			onFollow={() => goToCategory(category)}
		/>
	);
}

/** All the categories, the sections of one on a phone, or what the search finds. */
function NavEntries({ found }: { found: SectionEntry[] | null }): VNode {
	const { t: navT } = useTranslation("settings");
	const within = isMobileViewport() && visibleCategories().find(({ id }) => id === openCategory.value);
	if (found) {
		if (found.length === 0) return <EmptyState compact title={navT("nav.noMatch")} />;
		return (
			<div className="settings-nav-group">
				{found.map((section) => {
					const category = severalIn(categoryOf(section.id));
					return (
						<SectionLink
							key={section.id}
							section={section}
							hint={category ? categoryLabel(category, navT) : undefined}
						/>
					);
				})}
			</div>
		);
	}
	if (within) {
		return (
			<div className="settings-nav-group">
				{within.sections.map((section) => (
					<SectionLink key={section.id} section={section} />
				))}
			</div>
		);
	}
	return (
		<>
			{visibleGroups().map((group) => (
				<Fragment key={group.id}>
					<div className="settings-group-label">{navT(`nav.groups.${group.id}`)}</div>
					<div className="settings-nav-group">
						{group.categories.map((category) => (
							<CategoryLink key={category.id} category={category} />
						))}
					</div>
				</Fragment>
			))}
		</>
	);
}

function SettingsSidebar(): VNode {
	const { t: navT } = useTranslation("settings");
	const query = settingsQuery.value;
	const found = query.trim() ? findSections(query) : null;
	const inCategory = isMobileViewport() && !!openCategory.value;
	return (
		<div className="settings-sidebar">
			{inCategory ? null : (
				<div className="settings-sidebar-header">
					{isMobileViewport() ? null : <BackToSessions />}
					<SearchInput
						label={navT("nav.find")}
						value={query}
						onInput={(typed) => {
							settingsQuery.value = typed;
						}}
						onKeyDown={(event) => {
							if (event.key === "Enter" && found?.[0]) goToSection(found[0].id);
						}}
					/>
				</div>
			)}
			<nav className="settings-sidebar-nav" aria-label={t("common:header.settings")}>
				<NavEntries found={inCategory ? null : found} />
			</nav>
		</div>
	);
}

const TABS_ID = "settings";

/** The name of a category and its sections, over the one on screen. A phone lists them instead. */
function CategoryTabs({ category }: { category: SectionCategory }): VNode {
	const { t: navT } = useTranslation("settings");
	const name = categoryLabel(category, navT);
	return (
		<div className="settings-category">
			<div className="settings-category__name">{name}</div>
			<TabBar
				label={name}
				idBase={TABS_ID}
				// Each one opens a page.
				activation="manual"
				tabs={category.sections.map((section) => ({
					id: section.id,
					label: sectionLabel(section, navT),
					dot:
						section.id === "learning" && learningPendingCount.value
							? { label: t("learning:notify.navDot"), tone: "accent" }
							: undefined,
				}))}
				active={activeSection.value}
				onChange={goToSection}
			/>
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
	const category = mobile ? undefined : severalIn(categoryOf(section));
	const panel = category
		? ({ role: "tabpanel", id: `${TABS_ID}-panel-${section}`, "aria-labelledby": `${TABS_ID}-tab-${section}` } as const)
		: undefined;

	return (
		<div className="settings-layout">
			{mobile ? <PhoneBar listShown={showSidebar} /> : null}
			{showSidebar ? <SettingsSidebar /> : null}
			<div
				className="settings-content-wrap"
				data-page-named={mobile || !!category || undefined}
				hidden={mobile && showSidebar}
			>
				{category ? <CategoryTabs category={category} /> : null}
				<div {...panel} className="settings-panel">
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
					{section === "app" ? <AppSection /> : null}
					{section === "about" ? <AboutSection /> : null}
				</div>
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
			if (onOverPageEntry()) {
				showSectionList();
				return;
			}
			mobileSidebarVisible.value = !(isMobileViewport() && activeSection.value);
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
		const category = categoryAt(requestedSection);
		const startsOnList = isMobileViewport() && (!requestedSection || !!severalIn(category));
		const firstSection = startsOnList ? "" : (category?.sections[0].id ?? DEFAULT_SECTION);
		const section = isValidSection ? requestedSectionAlias : firstSection;
		activeSection.value = section;
		activeSubPath.value = isValidSection ? subPath : "";
		mobileSidebarVisible.value = !isMobileViewport() || startsOnList;
		openCategory.value = startsOnList && category ? category.id : null;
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
