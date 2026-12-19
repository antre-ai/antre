// Readability checks for controls: WCAG text contrast against the painted
// background, and no underline on anything styled as a button.

const { expect } = require("@playwright/test");

/** Force a theme before any page script runs. */
async function useTheme(page, theme) {
	await page.addInitScript((mode) => localStorage.setItem("antre-theme", mode), theme);
}

const CONTROLS =
	"button, a[href], [role=button], [role=tab], [role=menuitem], input[type=submit], input[type=button], [role=status], [role=alert]";

function auditControls(selector) {
	const parse = (value) => {
		const match = value.match(/rgba?\(([^)]+)\)/);
		if (!match) return null;
		const parts = match[1]
			.split(/[\s,/]+/)
			.filter(Boolean)
			.map(Number);
		return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
	};
	const over = (top, bottom) => ({
		r: top.r * top.a + bottom.r * (1 - top.a),
		g: top.g * top.a + bottom.g * (1 - top.a),
		b: top.b * top.a + bottom.b * (1 - top.a),
		a: 1,
	});
	const luminance = ({ r, g, b }) => {
		const lin = (channel) => {
			const c = channel / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		};
		return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
	};
	const ratio = (fg, bg) => {
		const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
		return (hi + 0.05) / (lo + 0.05);
	};
	// Background actually painted behind `el`, or null when an image or a
	// gradient makes it unknowable.
	const backdrop = (el) => {
		const layers = [];
		for (let node = el; node; node = node.parentElement) {
			const style = getComputedStyle(node);
			if (style.backgroundImage !== "none") return null;
			const color = parse(style.backgroundColor);
			if (color && color.a > 0) {
				layers.push(color);
				if (color.a >= 1) break;
			}
		}
		const root = parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
		return layers.reduceRight((acc, layer) => over(layer, acc), { ...root, a: 1 });
	};
	const visible = (el) => {
		const rect = el.getBoundingClientRect();
		if (rect.width < 2 || rect.height < 2) return false;
		for (let node = el; node; node = node.parentElement) {
			const style = getComputedStyle(node);
			if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) < 0.99) return false;
		}
		return true;
	};
	const ownText = (el) =>
		Array.from(el.childNodes)
			.filter((node) => node.nodeType === Node.TEXT_NODE)
			.map((node) => node.textContent.trim())
			.join("")
			.trim();
	// A fill or a border makes it look like a button; a bare text button
	// inside a sentence is a link and may be underlined.
	const looksLikeButton = (el) => {
		const style = getComputedStyle(el);
		const fill = parse(style.backgroundColor);
		const border = parse(style.borderTopColor);
		return (
			(fill !== null && fill.a > 0) ||
			style.backgroundImage !== "none" ||
			(Number.parseFloat(style.borderTopWidth) > 0 && border !== null && border.a > 0)
		);
	};

	const failures = [];
	for (const control of document.querySelectorAll(selector)) {
		if (control.matches(":disabled, [aria-disabled=true]") || !visible(control)) continue;
		const label = (control.innerText || control.value || "").trim().replace(/\s+/g, " ").slice(0, 40);
		const where = `${control.tagName.toLowerCase()}.${String(control.className).trim().split(/\s+/).join(".")} "${label}"`;
		if (looksLikeButton(control) && getComputedStyle(control).textDecorationLine.includes("underline")) {
			failures.push(`${where}: underlined button`);
		}
		const texts = [control, ...control.querySelectorAll("*")].filter((el) => ownText(el) && visible(el));
		for (const el of texts) {
			const style = getComputedStyle(el);
			const bg = backdrop(el);
			const fg = parse(style.color);
			if (!(bg && fg)) continue;
			const value = ratio(over(fg, bg), bg);
			const size = Number.parseFloat(style.fontSize);
			const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
			const min = large ? 3 : 4.5;
			if (value < min)
				failures.push(`${where}: contrast ${value.toFixed(2)} < ${min} (${style.color} on ${JSON.stringify(bg)})`);
		}
	}
	return Array.from(new Set(failures));
}

/**
 * Fail with every visible control whose text is unreadable or that is an underlined button.
 * `selector` audits something else than the controls, such as all the text of a page.
 */
async function expectReadableControls(page, label, selector = CONTROLS) {
	// Fade-ins would otherwise hide freshly rendered controls from the audit.
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
				.map((animation) => animation.finished.catch(() => undefined)),
		),
	);
	const failures = await page.evaluate(auditControls, selector);
	expect.soft(failures, `${label}:\n${failures.join("\n")}`).toEqual([]);
}

module.exports = { useTheme, expectReadableControls };
