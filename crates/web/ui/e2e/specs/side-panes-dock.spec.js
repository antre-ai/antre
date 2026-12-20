const { expect, test } = require("../base-test");
const { mockRpcs } = require("../mock-rpc");
const { expectRpcOk, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

const MOD = process.platform === "darwin" ? "Meta" : "Control";

function chooser(page) {
	return dock(page).getByRole("region", { name: "Open a pane", exact: true });
}

function toggle(page) {
	return page.getByRole("button", { name: "Panes", exact: true });
}

async function storedState(page, sessionKey = "main") {
	const raw = await page.evaluate((key) => localStorage.getItem(`antre-panes:${key}`), sessionKey);
	return raw ? JSON.parse(raw) : null;
}

test.describe("Side panes dock", () => {
	test.beforeEach(async ({ page }) => {
		await openChat(page);
	});

	test("the toolbar button opens the dock on the pane choices, then hides and restores it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(dock(page)).toHaveCount(0);
		await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");

		await toggle(page).click();
		await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
		await expect(page.getByRole("menu")).toHaveCount(0);
		await expect(chooser(page)).toBeVisible();
		for (const name of ["Terminal", "Files", "Changes", "Browser", "Side questions", "Canvas"]) {
			await expect(chooser(page).getByRole("button", { name, exact: true })).toBeVisible();
		}

		await chooser(page).getByRole("button", { name: "Files", exact: true }).click();
		await expect(chooser(page)).toHaveCount(0);
		const files = dock(page).getByRole("tab", { name: "Files", exact: true });
		await expect(files).toHaveAttribute("aria-selected", "true");
		await expect(files).toBeFocused();

		await dock(page).getByRole("button", { name: "Hide the panes", exact: true }).click();
		await expect(dock(page)).toHaveCount(0);
		await expect(toggle(page)).toBeFocused();
		await toggle(page).click();
		await expect(dock(page).getByRole("tab", { name: "Files", exact: true })).toHaveAttribute("aria-selected", "true");
		expect(pageErrors).toEqual([]);
	});

	test("the sidebar folds while a pane leaves too little to the conversation", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const body = page.locator("body");
		const fold = page.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ });
		await page.setViewportSize({ width: 900, height: 800 });
		await expect(body).not.toHaveClass(/sidebar-collapsed/);

		await toggle(page).click();
		await expect(body).toHaveClass(/sidebar-collapsed/);
		await dock(page).getByRole("button", { name: "Hide the panes", exact: true }).click();
		await expect(body).not.toHaveClass(/sidebar-collapsed/);

		// Opened again by hand, it stays beside this pane.
		await toggle(page).click();
		await expect(body).toHaveClass(/sidebar-collapsed/);
		await fold.click();
		await expect(body).not.toHaveClass(/sidebar-collapsed/);
		await openPaneFromMenu(page, "Files");
		await expect(body).not.toHaveClass(/sidebar-collapsed/);
		await dock(page).getByRole("button", { name: "Hide the panes", exact: true }).click();

		// Folded by the user, it does not come back with the end of the pane.
		await fold.click();
		await toggle(page).click();
		await expect(dock(page)).toBeVisible();
		await dock(page).getByRole("button", { name: "Hide the panes", exact: true }).click();
		await expect(body).toHaveClass(/sidebar-collapsed/);
		expect(pageErrors).toEqual([]);
	});

	test("the + menu adds panes and focuses one that is already open", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Files");
		await openPaneFromMenu(page, "Changes");
		const tabs = dock(page).getByRole("tab");
		await expect(tabs).toHaveText(["Files", "Changes"]);

		await dock(page).getByRole("button", { name: "Open a pane", exact: true }).click();
		const files = page.getByRole("menuitem", { name: /^Files/ });
		await expect(files).toContainText("Open");
		await expect(files.locator("kbd")).toBeVisible();
		await expect(page.getByRole("menuitem", { name: /^Terminal/ })).not.toContainText("Open");
		await files.click();
		await expect(tabs).toHaveText(["Files", "Changes"]);
		await expect(dock(page).getByRole("tab", { name: "Files", exact: true })).toHaveAttribute("aria-selected", "true");
		expect(pageErrors).toEqual([]);
	});

	test("tabs reorder by drag and keep their order across reloads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Terminal");
		await openPaneFromMenu(page, "Files");
		await openPaneFromMenu(page, "Changes");
		const tabs = dock(page).getByRole("tab");
		await expect(tabs).toHaveText(["Terminal", "Files", "Changes"]);

		const changes = dock(page).locator('[data-pane-tab="core/pane.changes"]');
		const terminal = dock(page).locator('[data-pane-tab="core/pane.terminal"]');
		await changes.dragTo(terminal, { targetPosition: { x: 4, y: 8 } });
		await expect(tabs).toHaveText(["Changes", "Terminal", "Files"]);

		await page.reload();
		await expect(dock(page).getByRole("tab")).toHaveText(["Changes", "Terminal", "Files"]);
		await expect(dock(page).getByRole("tab", { name: "Changes", exact: true })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		expect(await storedState(page)).toEqual({
			visible: true,
			open: ["core/pane.changes", "core/pane.terminal", "core/pane.files"],
			active: "core/pane.changes",
		});
		expect(pageErrors).toEqual([]);
	});

	test("the tab menu moves and closes tabs, and the last close shows the choices", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Files");
		await openPaneFromMenu(page, "Changes");
		const tabs = dock(page).getByRole("tab");

		await dock(page).getByRole("tab", { name: "Changes", exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move left", exact: true }).click();
		await expect(tabs).toHaveText(["Changes", "Files"]);

		await dock(page).getByRole("tab", { name: "Files", exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Close the others", exact: true }).click();
		await expect(tabs).toHaveText(["Files"]);

		await dock(page).getByRole("button", { name: "Close Files", exact: true }).click();
		await expect(tabs).toHaveCount(0);
		await expect(chooser(page)).toBeVisible();
		expect(await storedState(page)).toEqual({ visible: true, open: [], active: null });

		await dock(page).getByRole("button", { name: "Hide the panes", exact: true }).click();
		await expect(dock(page)).toHaveCount(0);
		expect(await storedState(page)).toBeNull();
		expect(pageErrors).toEqual([]);
	});

	test("the pane in front shows its actions behind a button", async ({ page }) => {
		await openPaneFromMenu(page, "Files");
		await openPaneFromMenu(page, "Changes");
		await dock(page).getByRole("button", { name: "Pane actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Close the others", exact: true }).click();
		await expect(dock(page).getByRole("tab")).toHaveText(["Changes"]);
	});

	test("side questions are asked one after the other in their pane", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, { "chat.send_sync": { text: "a block of changed lines" } });
		await openChat(page);
		await openPaneFromMenu(page, "Side questions");
		const field = dock(page).getByRole("textbox", { name: "Ask a side question", exact: true });
		await field.fill("what is a hunk");
		await field.press("Enter");
		await expect(dock(page).getByText("what is a hunk", { exact: true })).toBeVisible();
		await expect(dock(page).getByText("a block of changed lines", { exact: true })).toBeVisible();
		await expect(field).toHaveValue("");

		await field.fill("and a patch");
		await dock(page).getByRole("button", { name: "Send", exact: true }).click();
		await expect(dock(page).getByText("and a patch", { exact: true })).toBeVisible();
		await expect.poll(() => rpc.count("chat.send_sync")).toBe(2);
		await expect(page.locator("#messages")).not.toContainText("a hunk");
		expect(pageErrors).toEqual([]);
	});

	test("keyboard: Mod+Alt shortcuts and arrow keys on the tabs", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const tab = (name) => dock(page).getByRole("tab", { name, exact: true });
		await page.locator("#chatInput").click();

		await page.keyboard.press(`${MOD}+Alt+Digit3`);
		await expect(tab("Changes")).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press(`${MOD}+Alt+Digit2`);
		await expect(tab("Files")).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press(`${MOD}+Alt+Digit5`);
		await expect(tab("Side questions")).toHaveAttribute("aria-selected", "true");

		await page.keyboard.press(`${MOD}+Alt+BracketLeft`);
		await expect(tab("Files")).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press(`${MOD}+Alt+BracketRight`);
		await expect(tab("Side questions")).toHaveAttribute("aria-selected", "true");

		await page.keyboard.press(`${MOD}+Alt+KeyW`);
		await expect(tab("Side questions")).toHaveCount(0);
		await expect(dock(page).getByRole("tab")).toHaveText(["Changes", "Files"]);

		// The pane in front hides the dock; the tabs come back with it.
		await page.keyboard.press(`${MOD}+Alt+Digit2`);
		await expect(dock(page)).toHaveCount(0);
		await page.keyboard.press(`${MOD}+Alt+Digit0`);
		await expect(dock(page).getByRole("tab")).toHaveText(["Changes", "Files"]);

		await tab("Files").focus();
		await page.keyboard.press("ArrowLeft");
		await expect(tab("Changes")).toBeFocused();
		await expect(tab("Changes")).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press("Alt+Shift+ArrowRight");
		await expect(dock(page).getByRole("tab")).toHaveText(["Files", "Changes"]);
		await expect(tab("Changes")).toBeFocused();
		await page.keyboard.press("Delete");
		await expect(dock(page).getByRole("tab")).toHaveText(["Files"]);

		await expect(tab("Files")).toBeFocused();
		await page.keyboard.press(`${MOD}+Alt+Digit0`);
		await expect(dock(page)).toHaveCount(0);
		// What is typed next is for the message.
		await expect(page.locator("#chatInput")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("each session keeps its own tabs", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const other = `e2e-panes-other-${Date.now()}`;
		await expectRpcOk(page, "sessions.resolve", { key: other, include_history: false });
		await openPaneFromMenu(page, "Files");

		await navigateAndWait(page, `/chats/${other}`);
		await waitForWsConnected(page);
		await expect(dock(page)).toHaveCount(0);
		await openPaneFromMenu(page, "Terminal");

		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expect(dock(page).getByRole("tab")).toHaveText(["Files"]);
		expect((await storedState(page, other)).open).toEqual(["core/pane.terminal"]);
		await expectRpcOk(page, "sessions.delete", { key: other, force: true });
		expect(pageErrors).toEqual([]);
	});

	test("the canvas is a tab among the others", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Files");
		await openPaneFromMenu(page, "Canvas");
		await expect(dock(page).getByRole("tab")).toHaveText(["Files", "Canvas"]);
		const canvas = dock(page).getByRole("region", { name: "Design preview", exact: true });
		await expect(canvas.getByRole("radio", { name: /^Artifacts/ })).toBeChecked();
		await expect(canvas.getByRole("radio", { name: "Preview", exact: true })).toBeDisabled();
		expect(await storedState(page)).toMatchObject({ visible: true, active: "core/pane.canvas" });

		await page.reload();
		await expect(canvas).toBeVisible();
		await page.keyboard.press(`${MOD}+Alt+Digit8`);
		await expect(dock(page)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("any pane fills the window, and Escape or the button gives the conversation back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Files");
		const width = async () => Math.round((await dock(page).boundingBox()).width);
		await dock(page).getByRole("button", { name: "Full screen", exact: true }).click();
		await expect.poll(width).toBe(page.viewportSize().width);
		await page.keyboard.press("Escape");
		await expect.poll(width).toBeLessThan(page.viewportSize().width);

		await dock(page).getByRole("button", { name: "Full screen", exact: true }).click();
		await dock(page).getByRole("button", { name: "Exit full screen", exact: true }).click();
		await expect.poll(width).toBeLessThan(page.viewportSize().width);

		// It does not come back full screen.
		await dock(page).getByRole("button", { name: "Full screen", exact: true }).click();
		await dock(page).getByRole("button", { name: "Hide the panes", exact: true }).click();
		await toggle(page).click();
		await expect.poll(width).toBeLessThan(page.viewportSize().width);
		expect(pageErrors).toEqual([]);
	});

	test("the dock resizes with the keyboard", async ({ page }) => {
		await openPaneFromMenu(page, "Files");
		const handle = dock(page).getByRole("separator", { name: "Resize the panes", exact: true });
		const before = Number(await handle.getAttribute("aria-valuenow"));
		await handle.focus();
		await page.keyboard.press("ArrowLeft");
		await expect(handle).toHaveAttribute("aria-valuenow", String(before + 24));
	});

	test("on a phone the dock covers the screen", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 780 });
		await openPaneFromMenu(page, "Files");
		const box = await dock(page).boundingBox();
		expect(box.x).toBe(0);
		expect(Math.round(box.width)).toBe(390);
		await expect(dock(page).getByRole("separator")).toBeHidden();
	});
});
