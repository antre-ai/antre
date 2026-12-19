// ── Shared icons (CSS mask-image) ────────────────────────
export function makeTelegramIcon(): HTMLSpanElement {
	const el = document.createElement("span");
	el.className = "icon icon-telegram";
	return el;
}

export function makeTeamsIcon(): HTMLSpanElement {
	const el = document.createElement("span");
	el.className = "icon icon-msteams";
	return el;
}

export function makeDiscordIcon(): HTMLSpanElement {
	const el = document.createElement("span");
	el.className = "icon icon-discord";
	return el;
}

export function makeSlackIcon(): HTMLSpanElement {
	const el = document.createElement("span");
	el.className = "icon icon-slack";
	return el;
}

export function makeMatrixIcon(): HTMLSpanElement {
	const el = document.createElement("span");
	el.className = "icon icon-matrix";
	return el;
}

export function makeCronIcon(): HTMLSpanElement {
	const el = document.createElement("span");
	el.className = "icon icon-cron";
	return el;
}
