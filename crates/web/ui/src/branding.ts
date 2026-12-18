// ── App branding: name, tab title, favicon ──────────────────
//
// The app is always "Antre". An agent's own name and emoji belong to its
// sessions, never to the app.

export const APP_NAME = "Antre";

export interface PageTitleParts {
	/** The open session and its agent; none outside the chat. */
	session?: { title: string; agent: string } | null;
	branch?: string | null;
	/** Replies that arrived while the tab was hidden. */
	unread?: number;
}

export function formatPageTitle({ session, branch, unread = 0 }: PageTitleParts): string {
	const count = unread > 0 ? `(${unread}) ` : "";
	const prefix = branch ? `[${branch}] ` : "";
	const page = session ? `${session.title} \u00b7 ${session.agent} \u2014 ${APP_NAME}` : APP_NAME;
	return `${count}${prefix}${page}`;
}

export type FaviconStatus = "replying" | "approval";

const STATUS_COLORS: Record<FaviconStatus, string> = { replying: "--lake", approval: "--lantern" };
const SIZE = 64;
const DOT = { x: 49, y: 15, radius: 13, gap: 5 };

interface BaseIcon {
	link: HTMLLinkElement;
	href: string;
	type: string;
	sizes: string | null;
}

let baseIcons: BaseIcon[] | null = null;
let baseImage: Promise<HTMLImageElement> | null = null;
let wanted: FaviconStatus | null = null;

function iconLinks(): BaseIcon[] {
	baseIcons ??= [...document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')].map((link) => ({
		link,
		href: link.href,
		type: link.type,
		sizes: link.getAttribute("sizes"),
	}));
	return baseIcons;
}

function loadBaseImage(src: string): Promise<HTMLImageElement> {
	baseImage ??= new Promise((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => {
			baseImage = null;
			reject(new Error("favicon failed to load"));
		};
		image.src = src;
	});
	return baseImage;
}

function drawStatusIcon(image: HTMLImageElement, status: FaviconStatus): string | null {
	const canvas = document.createElement("canvas");
	canvas.width = SIZE;
	canvas.height = SIZE;
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	const circle = (radius: number): void => {
		ctx.beginPath();
		ctx.arc(DOT.x, DOT.y, radius, 0, Math.PI * 2);
		ctx.fill();
	};
	ctx.drawImage(image, 0, 0, SIZE, SIZE);
	ctx.globalCompositeOperation = "destination-out";
	circle(DOT.radius + DOT.gap);
	ctx.globalCompositeOperation = "source-over";
	ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(STATUS_COLORS[status]).trim();
	circle(DOT.radius);
	return canvas.toDataURL("image/png");
}

/** Put a status dot on the Antre favicon, or take it off with `null`. */
export async function setFaviconStatus(status: FaviconStatus | null): Promise<void> {
	wanted = status;
	const icons = iconLinks();
	if (!status) {
		for (const { link, href, type, sizes } of icons) {
			if (link.href === href) continue;
			link.type = type;
			if (sizes) link.setAttribute("sizes", sizes);
			link.href = href;
		}
		return;
	}
	const base = icons.find((icon) => icon.type === "image/png") ?? icons[0];
	if (!base) return;
	const image = await loadBaseImage(base.href).catch(() => null);
	// The status can change while the icon loads.
	if (!image || wanted !== status) return;
	const href = drawStatusIcon(image, status);
	if (!href) return;
	for (const { link } of icons) {
		link.type = "image/png";
		link.removeAttribute("sizes");
		link.href = href;
	}
}
