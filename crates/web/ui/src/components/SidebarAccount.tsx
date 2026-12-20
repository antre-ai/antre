// ── Settings and account entry at the bottom of the sidebar ─
//
// Settings and sign-out, behind one menu opened from the account row (the
// avatar alone on the collapsed rail).

import { render } from "preact";
import * as gon from "../gon";
import { t, useTranslation } from "../i18n";
import { closeSessions, isMobile } from "../mobile";
import { navigate } from "../router";
import { routes, settingsPath } from "../routes";
import { canSignOut, signOut } from "../stores/auth-ui-store";
import { learningPendingCount } from "../stores/learning-store";
import { StatusDot } from "./ui/Badge";
import { Icon } from "./ui/Icon";
import { Avatar } from "./ui/List";
import { MenuButton, type MenuItem, type MenuSpec } from "./ui/Menu";

/** Opens a page; on phones the drawer holding this menu closes first. */
function go(path: string): void {
	if (isMobile()) closeSessions();
	navigate(path);
}

function accountMenu(): MenuSpec {
	const items: MenuItem[] = [
		{
			id: "settings",
			label: t("common:header.settings"),
			icon: "settings",
			onSelect: () => go(isMobile() ? (routes.settings as string) : (routes.profile as string)),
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
	return { label: t("chat:a11y.accountMenu"), items, about: aboutYou() };
}

/** At the top of the sheet on phones: who is signed in, and where. */
function aboutYou(): MenuSpec["about"] {
	const name = gon.get("identity")?.user_name;
	if (!name) return undefined;
	const server = gon.get("instance_name");
	return {
		picture: <Avatar person>{initials(name)}</Avatar>,
		name,
		detail: server ? t("common:header.connectedTo", { server }) : undefined,
	};
}

function initials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	const letters = parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : name.trim().slice(0, 2);
	return letters.toUpperCase() || "?";
}

export function SidebarAccount() {
	const { t: commonT } = useTranslation("common");
	const identity = gon.get("identity");
	const name = identity?.user_name;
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
						<Avatar>{name ? initials(name) : <Icon name="settings" />}</Avatar>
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
				{name || commonT("header.settings")}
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
