// What a person notices first, checked on any page: controls of one row that differ in height, icon and round
// buttons that are not square, anything out of the screen, targets too small for a finger, tooltips of the browser.

const { expect } = require("@playwright/test");

const CONTROLS =
	"button, a.an-btn, input:not([type=checkbox], [type=radio], [type=range], [type=hidden], [type=file]), select, .an-input, .an-select, [role=combobox]";

/** Runs in the page. Functions are nested because Playwright sends the source of one function only. */
function findLayoutProblems({ controls, touch }) {
	const found = new Set();
	const boxOf = (element) => element.getBoundingClientRect();
	const about = (element) => {
		const name = (element.ariaLabel || element.textContent || element.placeholder || element.value || "")
			.trim()
			.slice(0, 30);
		return `<${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""} "${name}">`;
	};
	const seen = (element) => {
		const { width, height } = boxOf(element);
		// What a closed section holds keeps its size.
		if (width < 2 || height < 2 || !element.checkVisibility()) return false;
		const style = getComputedStyle(element);
		return (
			style.visibility !== "hidden" && style.opacity !== "0" && !element.closest(".sr-only, [inert], [data-any-height]")
		);
	};
	// The box a person sees is the one around the field, not the field in it.
	const shown = (element) => element.closest(".an-input, .an-select, .an-segment") ?? element;
	const all = [...new Set([...document.querySelectorAll(controls)].map(shown))].filter(seen);
	const isLink = (element) => element.matches(".an-btn--link") || getComputedStyle(element).display === "inline";

	const lone = all.filter(
		(element) => !(isLink(element) || element.closest("[role=option], [role=menu], [role=listbox]")),
	);
	for (let index = 0; index < lone.length; index++) {
		const one = boxOf(lone[index]);
		for (const other of lone.slice(index + 1)) {
			if (lone[index].contains(other) || other.contains(lone[index])) continue;
			const two = boxOf(other);
			const gap = Math.max(two.left - one.right, one.left - two.right);
			const sameLine = Math.abs(one.top + one.height / 2 - (two.top + two.height / 2)) < 6;
			if (!sameLine || gap < -1 || gap > 20 || Math.max(one.height, two.height) > 56) continue;
			if (Math.abs(one.height - two.height) > 1) {
				found.add(
					`${Math.round(one.height)} and ${Math.round(two.height)} px side by side: ${about(lone[index])} ${about(other)}`,
				);
			}
		}
	}

	for (const element of all.filter((control) => control.matches("button, a"))) {
		const { width, height } = boxOf(element);
		const round = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) >= Math.min(width, height) / 2 - 1;
		const iconOnly = !element.innerText?.trim() && element.childElementCount > 0;
		if (iconOnly && (round || element.matches(".an-btn--icon")) && width < 64 && Math.abs(width - height) > 1) {
			found.add(`not square, ${Math.round(width)} x ${Math.round(height)}: ${about(element)}`);
		}
	}

	const scrolls = (element) => {
		for (let node = element.parentElement; node; node = node.parentElement) {
			if (["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(node).overflowX)) return true;
		}
		return false;
	};
	const root = document.documentElement;
	if (root.scrollWidth > window.innerWidth) found.add(`the page scrolls sideways, ${root.scrollWidth} px`);
	for (const element of document.body.querySelectorAll("*")) {
		const { right, left, width } = boxOf(element);
		if (
			width > 0 &&
			right > window.innerWidth + 0.5 &&
			left < window.innerWidth &&
			seen(element) &&
			!scrolls(element)
		) {
			found.add(`out of the screen: ${about(element)}`);
		}
	}

	// A control cut by a box that hides what overflows can never be reached.
	for (const element of all) {
		const { left, right, width } = boxOf(element);
		for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
			const overflow = getComputedStyle(node).overflowX;
			if (overflow === "auto" || overflow === "scroll") break;
			if (overflow !== "hidden" && overflow !== "clip") continue;
			const frame = boxOf(node);
			if (Math.min(right, frame.right) - Math.max(left, frame.left) < width - 2)
				found.add(`cut by its container: ${about(element)}`);
			break;
		}
	}

	if (touch) {
		// Under an open layer nothing can be touched.
		const layer = [...document.querySelectorAll("dialog[open], [role=dialog], [role=menu], [role=listbox]")]
			.filter(seen)
			.at(-1);
		for (const element of (layer ? all.filter((control) => layer.contains(control)) : all).filter(
			(control) => !(isLink(control) || control.matches(":disabled, .an-input--sm, .an-chip__remove")),
		)) {
			element.scrollIntoView({ block: "center" });
			const { left, top, width, height } = boxOf(element);
			for (const shift of [-20, 20]) {
				const hit = document.elementFromPoint(left + width / 2, top + height / 2 + shift);
				if (
					hit &&
					(element.contains(hit) || (hit.contains(element) === false && hit.closest("label")?.contains(element)))
				)
					continue;
				found.add(`small for a finger, ${Math.round(width)} x ${Math.round(height)}: ${about(element)}`);
				break;
			}
		}
	}

	// The tooltips are drawn by the page: those of the browser cannot be read on touch nor with the keyboard.
	for (const element of document.querySelectorAll("[title]:not(iframe)")) {
		if (seen(element)) found.add(`tooltip of the browser "${element.title.slice(0, 40)}": ${about(element)}`);
	}
	return [...found];
}

/** A page is asked again until it is right: what is checked is the page at rest, not the way to it. */
async function expectTidyLayout(page, where, options = {}) {
	await expect(page.locator(".an-loading:visible"), where).toHaveCount(0);
	await expect
		.poll(() => page.evaluate(findLayoutProblems, { controls: CONTROLS, ...options }), { message: where })
		.toEqual([]);
}

module.exports = { expectTidyLayout };
