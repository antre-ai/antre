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
import { StatusDot } from "./ui/Badge";
import type { IconName } from "./ui/Icon";
import { Avatar } from "./ui/List";
import { MenuButton, type MenuItem, type MenuSpec } from "./ui/Menu";

const LINKS: Array<{ id: string; labelKey: string; href: string; icon: IconName }> = [
	{
		id: "changelog",
		labelKey: "common:header.changelog",
		href: "https://github.com/antre-ai/antre/releases",
		icon: "scroll",
	},
	{
		id: "issues",
		labelKey: "common:header.reportIssueTitle",
		href: "https://github.com/antre-ai/antre/issues/new/choose",
		icon: "target",
	},
	{
		id: "discussions",
		labelKey: "common:header.discussions",
		href: "https://github.com/antre-ai/antre/discussions",
		icon: "chat",
	},
];

const THEMES: Array<{ mode: ThemeMode; labelKey: string; icon: IconName }> = [
	{ mode: "light", labelKey: "common:header.themeLight", icon: "sun" },
	{ mode: "system", labelKey: "common:header.themeSystem", icon: "monitor" },
	{ mode: "dark", labelKey: "common:header.themeDark", icon: "moon" },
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
			icon: "settings",
			onSelect: () => go(routes.profile as string),
		},
		{
			id: "appearance",
			label: t("settings:appearance.title"),
			icon: "palette",
			onSelect: () => go(settingsPath("appearance")),
		},
		...(learningPendingCount.value
			? [
					{
						id: "learning",
						label: t("learning:notify.menuItem", { count: learningPendingCount.value }),
						icon: "layers" as const,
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
			href: link.href,
		})),
	];
	if (canSignOut.value) {
		items.push({
			id: "sign-out",
			label: t("common:header.signOut"),
			icon: "logout",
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
	const menuName = commonT("chat:a11y.accountMenu");
	const label = pending ? `${menuName}, ${commonT("learning:notify.awaiting", { count: pending })}` : menuName;
	return (
		<div className="sidebar-account flex items-center">
			<MenuButton
				variant="ghost"
				size="md"
				className="sidebar-account-btn flex-1 min-w-0"
				icon={
					<span className="relative flex">
						<Avatar>{initials(name)}</Avatar>
						{pending ? (
							<span className="sidebar-account-dot">
								<StatusDot tone="accent" />
							</span>
						) : null}
					</span>
				}
				label={label}
				title={label}
				getMenu={accountMenu}
			>
				{name}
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
