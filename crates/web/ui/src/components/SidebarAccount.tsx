// ── Settings and account entry at the bottom of the sidebar ─
//
// Settings, the theme, project links and sign-out, behind one menu opened
// from the account row (the avatar alone on the collapsed rail).

import { render } from "preact";
import * as gon from "../gon";
import { t, useTranslation } from "../i18n";
import { closeSessions, isMobile } from "../mobile";
import { navigate } from "../router";
import { routes, settingsPath } from "../routes";
import { canSignOut, signOut } from "../stores/auth-ui-store";
import { learningPendingCount } from "../stores/learning-store";
import { setThemeMode, type ThemeMode, themeMode } from "../theme";
import { MenuButton, type MenuItem, type MenuSpec } from "./ui/Menu";

const LINKS: Array<{ id: string; labelKey: string; href: string; icon: string }> = [
	{
		id: "changelog",
		labelKey: "common:header.changelog",
		href: "https://github.com/antre-ai/antre/releases",
		icon: "icon-document",
	},
	{
		id: "issues",
		labelKey: "common:header.reportIssueTitle",
		href: "https://github.com/antre-ai/antre/issues/new/choose",
		icon: "icon-github-issue",
	},
	{
		id: "discussions",
		labelKey: "common:header.discussions",
		href: "https://github.com/antre-ai/antre/discussions",
		icon: "icon-github-discussion",
	},
];

const THEMES: Array<{ mode: ThemeMode; labelKey: string; icon: string }> = [
	{ mode: "light", labelKey: "common:header.themeLight", icon: "icon-sun" },
	{ mode: "system", labelKey: "common:header.themeSystem", icon: "icon-monitor" },
	{ mode: "dark", labelKey: "common:header.themeDark", icon: "icon-moon" },
];

/** Opens a page; on phones the drawer holding this menu closes first. */
function go(path: string): void {
	if (isMobile()) closeSessions();
	navigate(path);
}

function accountMenu(): MenuSpec {
	const currentTheme = themeMode();
	const items: MenuItem[] = [
		{
			id: "settings",
			label: t("common:header.settings"),
			icon: "icon-settings",
			onSelect: () => go(routes.profile as string),
		},
		{
			id: "appearance",
			label: t("settings:appearance.title"),
			icon: "icon-palette",
			onSelect: () => go(settingsPath("appearance")),
		},
		...(learningPendingCount.value
			? [
					{
						id: "learning",
						label: t("learning:notify.menuItem", { count: learningPendingCount.value }),
						icon: "icon-brain",
						onSelect: () => go(settingsPath("learning")),
					},
				]
			: []),
		...THEMES.map(({ mode, labelKey, icon }, index) => ({
			id: `theme-${mode}`,
			label: t(labelKey),
			icon,
			checked: currentTheme === mode,
			separatorBefore: index === 0,
			onSelect: () => setThemeMode(mode),
		})),
		...LINKS.map((link, index) => ({
			id: link.id,
			label: t(link.labelKey),
			icon: link.icon,
			separatorBefore: index === 0,
			onSelect: () => {
				window.open(link.href, "_blank", "noopener,noreferrer");
			},
		})),
	];
	if (canSignOut.value) {
		items.push({
			id: "sign-out",
			label: t("common:header.signOut"),
			icon: "icon-logout",
			separatorBefore: true,
			onSelect: signOut,
		});
	}
	return { label: t("chat:a11y.accountMenu"), items };
}

function initials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	const letters = parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : name.trim().slice(0, 2);
	return letters.toUpperCase() || "?";
}

export function SidebarAccount() {
	const { t: commonT } = useTranslation("common");
	const identity = gon.get("identity");
	const name = identity?.user_name || commonT("header.settings");
	const pending = learningPendingCount.value;
	return (
		<div className="sidebar-account flex items-center px-1 py-1.5">
			<MenuButton
				bare
				className="sidebar-account-btn flex-1 min-w-0 flex items-center gap-2 bg-transparent border-0 cursor-pointer text-left p-1 rounded-corner-m"
				label={
					pending
						? `${commonT("chat:a11y.accountMenu")}, ${commonT("learning:notify.awaiting", { count: pending })}`
						: commonT("chat:a11y.accountMenu")
				}
				getMenu={accountMenu}
			>
				<span
					className="sidebar-account-avatar relative shrink-0 w-8 h-8 grid place-items-center rounded-corner-m bg-raised-2 border border-line font-display text-[13px] font-semibold text-ink-strong"
					aria-hidden="true"
				>
					{initials(name)}
					{pending ? <span className="sidebar-account-dot" /> : null}
				</span>
				<span className="truncate font-display text-label text-ink-strong">{name}</span>
			</MenuButton>
		</div>
	);
}

export function mountSidebarAccount(): void {
	const mount = document.getElementById("sidebarAccountMount");
	if (!mount) return;
	render(<SidebarAccount />, mount);
	document.body.classList.add("has-sidebar-account");
}
