const fs = require("node:fs");
const path = require("node:path");
const { expect, test } = require("../base-test");
const { expectRpcOk, watchPageErrors } = require("../helpers");
const { bindProject, dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

async function closeTerminals(page) {
	await page.evaluate(async () => {
		const response = await fetch("/api/terminal/session/tabs?session=main");
		const body = await response.json();
		for (const tab of body.tabs ?? []) {
			await fetch(`/api/terminal/session/tabs?session=main&tab=${tab.id}`, { method: "DELETE" });
		}
	});
}

const MOD = process.platform === "darwin" ? "Meta" : "Control";

/** Coloured words of the terminal under 4.5:1 on its ground, or drawn on the ground of the other theme. */
function faintInks() {
	const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
	const luminance = (colour) => {
		canvas.fillStyle = colour;
		canvas.fillRect(0, 0, 1, 1);
		const [red, green, blue] = [...canvas.getImageData(0, 0, 1, 1).data].map((channel) => {
			const share = channel / 255;
			return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
	};
	const ground = getComputedStyle(document.documentElement).getPropertyValue("--code-bg").trim();
	const viewport = document.querySelector("[data-testid=session-terminal] .xterm-scrollable-element");
	const drawn = getComputedStyle(viewport).backgroundColor;
	const found = luminance(drawn) === luminance(ground) ? [] : [`ground ${drawn}, not ${ground}`];
	for (const span of document.querySelectorAll("[data-testid=session-terminal] .xterm-rows span")) {
		if (!/^ink-\d+/.test(span.textContent)) continue;
		const colour = getComputedStyle(span).color;
		const [high, low] = [luminance(colour), luminance(ground)].sort((one, other) => other - one);
		const ratio = (high + 0.05) / (low + 0.05);
		if (ratio < 4.45) found.push(`${span.textContent.trim()}: ${colour}, ${ratio.toFixed(2)}`);
	}
	return found;
}

test.describe("Terminal pane", () => {
	let project = null;

	test.beforeEach(async ({ page }) => {
		await openChat(page);
		await closeTerminals(page);
		project = await bindProject(page, { "marker.txt": "terminal-pane\n" });
	});

	test.afterEach(async ({ page }) => {
		await closeTerminals(page);
		await project?.unbind();
		project = null;
	});

	test("opens a shell in the session's project and keeps it across reopen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Terminal");
		const terminal = page.getByTestId("session-terminal");
		await expect(terminal.locator(".xterm-rows")).toBeVisible();
		await expect(dock(page).getByText(project.directory, { exact: true })).toBeVisible();

		await terminal.click();
		await page.keyboard.type("cat marker.txt; echo done-$((6*7))\n");
		await expect(terminal.locator(".xterm-rows")).toContainText("terminal-pane");
		await expect(terminal.locator(".xterm-rows")).toContainText("done-42");

		await dock(page).getByRole("button", { name: "Close Terminal", exact: true }).click();
		await openPaneFromMenu(page, "Terminal");
		await expect(page.getByTestId("session-terminal").locator(".xterm-rows")).toContainText("done-42");
		expect(pageErrors).toEqual([]);
	});

	test("keeps the colours of programs readable, and follows the theme", async ({ page }) => {
		await openPaneFromMenu(page, "Terminal");
		const rows = page.getByTestId("session-terminal").locator(".xterm-rows");
		await expect(rows).toBeVisible();
		await page.getByTestId("session-terminal").click();
		const codes = [30, 31, 32, 33, 34, 35, 36, 37, 90, 91, 92, 93, 94, 95, 96, 97];
		await page.keyboard.type(
			`clear; printf '${codes.map((code) => `\\033[${code}mink-${code} `).join("")}\\033[0m\\n'\n`,
		);
		await expect(rows.locator("span", { hasText: /^ink-97/ })).toBeVisible();
		for (const theme of ["light", "dark"]) {
			await page.evaluate((name) => document.documentElement.setAttribute("data-theme", name), theme);
			await expect.poll(() => page.evaluate(faintInks), { message: theme }).toEqual([]);
		}
	});

	test("sends recent output to the composer", async ({ page }) => {
		await openPaneFromMenu(page, "Terminal");
		const terminal = page.getByTestId("session-terminal");
		await expect(terminal.locator(".xterm-rows")).toBeVisible();
		await terminal.click();
		await page.keyboard.type("echo for-the-agent\n");
		await expect(terminal.locator(".xterm-rows")).toContainText("for-the-agent", { useInnerText: true });
		await terminal.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Add the output to the message", exact: true }).click();
		await expect(page.locator("#chatInput")).toHaveValue(/Output from my terminal[\s\S]*for-the-agent/);
		await page.locator("#chatInput").fill("");
	});

	test("shows the actions of the terminal behind a button", async ({ page }) => {
		await openPaneFromMenu(page, "Terminal");
		await expect(page.getByTestId("session-terminal").locator(".xterm-rows")).toBeVisible();
		await dock(page).getByRole("button", { name: "Terminal actions", exact: true }).click();
		await expect(page.getByRole("menuitem")).toHaveText([
			"Add the output to the message",
			"Copy",
			"Clear the terminal",
		]);
	});

	test("opens and closes extra terminals", async ({ page }) => {
		await openPaneFromMenu(page, "Terminal");
		const tabs = dock(page).getByRole("tablist", { name: "Terminals", exact: true }).getByRole("tab");
		await expect(tabs).toHaveCount(1);
		await dock(page).getByRole("button", { name: "New terminal", exact: true }).click();
		await expect(tabs).toHaveCount(2);
		await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
		await expect(tabs).toHaveText(["Terminal 1", "Terminal 2"]);
		await dock(page).getByRole("button", { name: "Close Terminal 1", exact: true }).click();
		await expect(tabs).toHaveText(["Terminal 2"]);
		const listed = await page.evaluate(() =>
			fetch("/api/terminal/session/tabs?session=main").then((response) => response.json()),
		);
		expect(listed.tabs).toHaveLength(1);
	});

	test("the arrows and Delete stay on the tabs, and Enter goes in the shell", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Terminal");
		const bar = dock(page).getByRole("tablist", { name: "Terminals", exact: true });
		const tab = (name) => bar.getByRole("tab", { name, exact: true });
		const shell = () => page.locator("[data-testid=session-terminal] textarea:focus");
		for (const count of [2, 3]) {
			await dock(page).getByRole("button", { name: "New terminal", exact: true }).click();
			await expect(bar.getByRole("tab")).toHaveCount(count);
		}
		await tab("Terminal 3").press("ArrowLeft");
		await expect(tab("Terminal 2")).toBeFocused();
		await expect(tab("Terminal 3")).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press("Enter");
		await expect(tab("Terminal 2")).toHaveAttribute("aria-selected", "true");
		await expect(shell()).toHaveCount(1);

		await tab("Terminal 2").press("Delete");
		await expect(bar.getByRole("tab")).toHaveText(["Terminal 1", "Terminal 3"]);
		await expect(tab("Terminal 3")).toBeFocused();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await expect(tab("Terminal 3")).toBeFocused();
		await page.keyboard.press("Delete");
		await expect(bar.getByRole("tab")).toHaveText(["Terminal 1"]);
		expect(pageErrors).toEqual([]);
	});

	test("the arrows of the tabs of the panes do not stop in the shell", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Terminal");
		await expect(page.getByTestId("session-terminal").locator(".xterm-rows")).toBeVisible();
		await openPaneFromMenu(page, "Changes");
		const tab = (name) => dock(page).getByRole("tab", { name, exact: true });
		await tab("Changes").press("ArrowLeft");
		await expect(tab("Terminal")).toHaveAttribute("aria-selected", "true");
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await expect(tab("Terminal")).toBeFocused();
		await page.keyboard.press("ArrowRight");
		await expect(tab("Changes")).toBeFocused();
		// A shortcut is another thing: it goes to the shell.
		await page.keyboard.press(`${MOD}+Alt+Digit1`);
		await expect(page.locator("[data-testid=session-terminal] textarea")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("says where each shell was started once the session has another project", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Terminal");
		const tabs = dock(page).getByRole("tablist", { name: "Terminals", exact: true }).getByRole("tab");
		await expect(tabs).toHaveText(["Terminal 1"]);
		const first = project;
		project = await bindProject(page, { "marker.txt": "other\n" });
		try {
			await dock(page).getByRole("button", { name: "New terminal", exact: true }).click();
			await expect(tabs).toHaveText([
				`Terminal 1 · ${path.basename(first.directory)}`,
				`Terminal 2 · ${path.basename(project.directory)}`,
			]);
			await expect(dock(page).getByText(project.directory, { exact: true })).toBeVisible();
			await tabs.first().click();
			await expect(dock(page).getByText(first.directory, { exact: true })).toBeVisible();
		} finally {
			await closeTerminals(page);
			await expectRpcOk(page, "projects.delete", { id: first.id });
			fs.rmSync(first.directory, { recursive: true, force: true });
		}
		expect(pageErrors).toEqual([]);
	});

	test("does not take a project called sandbox for a container", async ({ page }) => {
		await page.route("**/api/terminal/session/tabs**", (route) =>
			route.fulfill({
				json: {
					tabs: [
						{ id: "1", title: "sandbox", cwd: "/work/sandbox", sandbox: false },
						{ id: "2", title: "sandbox 2", cwd: "/work", sandbox: true },
					],
					cwd: "/work/sandbox",
					canWrite: true,
				},
			}),
		);
		await page.routeWebSocket(/\/api\/terminal/, (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await openPaneFromMenu(page, "Terminal");
		const tabs = dock(page).getByRole("tablist", { name: "Terminals", exact: true }).getByRole("tab");
		await expect(tabs).toHaveText([/^Terminal 1\b/, /^Sandbox 2\b/]);
	});
});
