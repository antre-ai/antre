const { expect } = require("@playwright/test");
const { useTheme: forceTheme } = require("../contrast");

const THEMES = ["dark", "light"];

const SCREENS = {
	1280: { viewport: { width: 1280, height: 800 } },
	390: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
};

const FAMILIES = ["actions", "fields", "choices", "content", "feedback", "overlays", "tokens"];

/** `legacy` also loads the app's older style sheets, which the pages still use. */
async function openGallery(page, family, theme = "dark", { legacy = false } = {}) {
	await forceTheme(page, theme);
	await page.goto(`/?page=${family}${legacy ? "&legacy=1" : ""}`);
	await page.locator("html[data-ready=true]").waitFor();
	await page.evaluate(() => document.fonts.ready);
}

async function openFromButton(page, theme, name) {
	await openGallery(page, "overlays", theme);
	await page.getByRole("button", { name, exact: true }).click();
}

async function settled(page) {
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
				.map((animation) => animation.finished.catch(() => undefined)),
		),
	);
}

/** What opens over a page: how to open it, and what must then be on screen. */
const OVERLAYS = {
	async dialog(page, theme) {
		await openFromButton(page, theme, "Short form");
		await expect(page.getByRole("dialog", { name: "Add a channel" })).toBeVisible();
		await settled(page);
	},
	async "dialog-long"(page, theme) {
		await openFromButton(page, theme, "Long form");
		await expect(page.getByRole("dialog", { name: "Edit the channel" })).toBeVisible();
		await settled(page);
	},
	async "dialog-picker"(page, theme) {
		await openFromButton(page, theme, "Short form");
		await settled(page);
		await page.getByRole("combobox", { name: "Model" }).click();
		await expect(page.getByRole("listbox")).toBeVisible();
		await settled(page);
	},
	async palette(page, theme) {
		await openFromButton(page, theme, "Command palette");
		await expect(page.getByRole("listbox")).toBeVisible();
		await settled(page);
	},
	async confirm(page, theme) {
		await openFromButton(page, theme, "Cannot be undone");
		await expect(page.getByRole("alertdialog")).toBeVisible();
		await settled(page);
	},
	async menu(page, theme) {
		await openFromButton(page, theme, "Actions for Release notes");
		await expect(page.getByRole("menu")).toBeVisible();
		await settled(page);
	},
	async picker(page, theme) {
		await openGallery(page, "fields", theme);
		await page.getByRole("combobox", { name: "Model", exact: true }).click();
		await expect(page.getByRole("listbox")).toBeVisible();
		await settled(page);
	},
	async toasts(page, theme) {
		await openFromButton(page, theme, "Show the toasts");
		await expect(page.getByText("Channel saved", { exact: true })).toBeVisible();
		await settled(page);
	},
};

module.exports = { FAMILIES, OVERLAYS, SCREENS, THEMES, openGallery, settled };
