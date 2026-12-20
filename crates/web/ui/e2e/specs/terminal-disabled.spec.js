const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

const PERSISTENT = {
	type: "ready",
	available: true,
	persistenceEnabled: true,
	persistenceAvailable: true,
	user: "ada",
};

const CONTAINERS = [
	{ name: "antre-sandbox-main", state: "running", backend: "docker" },
	{ name: "antre-sandbox-old", state: "stopped", backend: "docker" },
];

/** A shell without a machine behind it: the page talks to the returned socket, and nothing runs. */
async function mockShell(page, ready, windows = [], containers = CONTAINERS) {
	const shell = { sent: [], addresses: [], socket: null, refuses: false, listAnswer: null };
	const list = { available: ready.persistenceEnabled, windows, activeWindowId: windows[0]?.id };
	await page.route("**/api/terminal/windows", async (route) => {
		await shell.listAnswer;
		if (route.request().method() === "POST") {
			list.windows = [...list.windows, { id: "@9", index: 9, name: "new", active: true }];
			list.activeWindowId = "@9";
			await route.fulfill({ json: { ...list, window: { id: "@9" } } });
			return;
		}
		await route.fulfill({ json: list });
	});
	await page.route("**/api/sandbox/containers", (route) => route.fulfill({ json: { containers } }));
	await page.routeWebSocket(/\/api\/terminal\/ws/, (socket) => {
		shell.addresses.push(socket.url());
		shell.socket = socket;
		if (shell.refuses) {
			socket.close();
			return;
		}
		socket.onMessage((message) => {
			const sent = JSON.parse(message);
			shell.sent.push(sent);
			if (sent.type === "switch_window") socket.send(JSON.stringify({ type: "active_window", windowId: sent.window }));
		});
		const asked = new URL(socket.url()).searchParams.get("window");
		socket.send(JSON.stringify({ ...ready, activeWindowId: asked ?? windows[0]?.id }));
	});
	return shell;
}

test.describe("Terminal disabled state", () => {
	test("shows disabled message when terminal_enabled is false in gon", async ({ page }) => {
		var errors = watchPageErrors(page);

		// Intercept the server's inline `window.__ANTRE__ = {...}` assignment and
		// force terminal_enabled off while preserving the rest of the gon payload.
		await page.addInitScript(() => {
			var gonValue = { terminal_enabled: false };
			Object.defineProperty(window, "__ANTRE__", {
				configurable: true,
				get() {
					return gonValue;
				},
				set(value) {
					gonValue = { ...(value || {}), terminal_enabled: false };
				},
			});
		});

		await navigateAndWait(page, "/settings/terminal");
		await waitForWsConnected(page);

		// The disabled message should be visible.
		await expect(page.getByText(/The terminal is turned off\./)).toBeVisible({ timeout: 10_000 });

		// The xterm container should NOT be present.
		await expect(page.locator("#terminalOutput")).toHaveCount(0);

		expect(errors).toHaveLength(0);
	});

	test("shows terminal when terminal_enabled is true in gon", async ({ page }) => {
		var errors = watchPageErrors(page);

		await navigateAndWait(page, "/settings/terminal");
		await waitForWsConnected(page);

		// The disabled message should NOT be visible (terminal_enabled defaults to true).
		await expect(page.getByText(/The terminal is turned off\./)).not.toBeVisible();

		await expect(page.getByTestId("terminal-page")).toBeVisible({ timeout: 10_000 });
		await expect(page.getByRole("heading", { name: "Terminal", exact: true })).toBeVisible();
		await expect(page.locator("#terminalOutput .xterm")).toBeVisible();

		expect(errors).toHaveLength(0);
	});
});

test.describe("Terminal controls", () => {
	test("the tmux windows are tabs, and the keys of the header reach the shell", async ({ page }) => {
		const errors = watchPageErrors(page);
		const shell = await mockShell(page, PERSISTENT, [
			{ id: "@1", index: 0, name: "zsh", active: true },
			{ id: "@2", index: 1, name: "logs", active: false },
		]);
		await navigateAndWait(page, "/settings/terminal");

		await expect(page.getByText("Shell of ada, kept when you leave this page (tmux)", { exact: true })).toBeVisible();
		await expect(page.locator("#terminalHintActions")).toBeHidden();
		const tabs = page.getByRole("tablist", { name: "Tabs of the terminal", exact: true });
		await expect(tabs.getByRole("tab", { name: "0: zsh", exact: true })).toHaveAttribute("aria-selected", "true");
		const logs = tabs.getByRole("tab", { name: "1: logs", exact: true });
		await logs.click();
		await expect(logs).toHaveAttribute("aria-selected", "true");
		await expect(page.getByRole("tabpanel", { name: "1: logs", exact: true })).toBeVisible();
		await expect(page.getByText("Tab changed", { exact: true })).toBeVisible();
		expect(shell.sent).toContainEqual({ type: "switch_window", window: "@2" });

		await page.getByRole("button", { name: "Ctrl+C", exact: true }).click();
		await page.getByRole("button", { name: "Clear", exact: true }).click();
		await page.getByRole("button", { name: "Restart", exact: true }).click();
		await expect
			.poll(() => shell.sent.filter(({ type }) => type === "control").map(({ action }) => action))
			.toEqual(["ctrl_c", "clear", "restart"]);
		expect(errors).toHaveLength(0);
	});

	test("a phone does not zoom in when the shell takes the focus", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await mockShell(page, PERSISTENT);
		await navigateAndWait(page, "/settings/terminal");
		await expect(page.getByRole("textbox", { name: "Terminal input", exact: true })).toHaveCSS("font-size", "16px");
	});

	test("a running container can be the target, and the page forgets it when it is left", async ({ page }) => {
		const errors = watchPageErrors(page);
		const shell = await mockShell(page, PERSISTENT, [{ id: "@1", index: 0, name: "zsh", active: true }]);
		await navigateAndWait(page, "/settings/terminal");

		const target = page.getByRole("combobox", { name: "Runs on", exact: true });
		await expect(target.getByRole("option")).toHaveText(["This machine", "antre-sandbox-main"]);
		await expect(page.getByText("Shell of ada, kept when you leave this page (tmux)", { exact: true })).toBeVisible();
		await expect(page.getByRole("tab", { name: "0: zsh", exact: true })).toBeVisible();
		await target.selectOption("antre-sandbox-main");
		await expect.poll(() => shell.addresses.at(-1)).toContain("container=antre-sandbox-main&backend=docker");

		// The tmux windows are those of the host: they would do nothing here.
		await expect(
			page.getByText("Shell in the container antre-sandbox-main, which ends when you leave this page", { exact: true }),
		).toBeVisible();
		await expect(page.getByRole("tablist", { name: "Tabs of the terminal", exact: true })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Open a tab", exact: true })).toBeDisabled();
		await expect(page.getByText("Install tmux to keep your shells", { exact: true })).toBeHidden();

		await page.getByRole("link", { name: "Logs", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Logs", exact: true })).toBeVisible();
		await page.getByRole("link", { name: "Terminal", exact: true }).click();
		await expect(target).toHaveValue("");
		await expect.poll(() => shell.addresses.length).toBeGreaterThan(2);
		expect(shell.addresses.at(-1)).not.toContain("container=");
		expect(errors).toHaveLength(0);
	});

	test("a session that changed engine has a container on each, told apart by its engine", async ({ page }) => {
		const errors = watchPageErrors(page);
		const shell = await mockShell(
			page,
			PERSISTENT,
			[],
			[
				{ name: "antre-sandbox-main", state: "running", backend: "docker" },
				{ name: "antre-sandbox-main", state: "running", backend: "podman" },
				{ name: "antre-sandbox-other", state: "running", backend: "podman" },
			],
		);
		await navigateAndWait(page, "/settings/terminal");

		const target = page.getByRole("combobox", { name: "Runs on", exact: true });
		await expect(target.getByRole("option")).toHaveText([
			"This machine",
			"antre-sandbox-main (Docker)",
			"antre-sandbox-main (Podman)",
			"antre-sandbox-other",
		]);
		await target.selectOption("antre-sandbox-main (Podman)");
		await expect.poll(() => shell.addresses.at(-1)).toContain("container=antre-sandbox-main&backend=podman");
		await expect(
			page.getByText("Shell in the container antre-sandbox-main (Podman), which ends when you leave this page", {
				exact: true,
			}),
		).toBeVisible();

		await target.selectOption("This machine");
		await expect.poll(() => shell.addresses.at(-1)).not.toContain("container=");
		expect(errors).toHaveLength(0);
	});

	test("without tmux, the page offers the command that installs it", async ({ page }) => {
		const errors = watchPageErrors(page);
		const command = "brew install tmux";
		const shell = await mockShell(page, {
			type: "ready",
			available: true,
			persistenceEnabled: false,
			persistenceAvailable: false,
			tmuxInstallCommand: command,
			user: "ada",
		});
		await navigateAndWait(page, "/settings/terminal");

		await expect(page.getByText("Install tmux to keep your shells", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Open a tab", exact: true })).toBeDisabled();
		await expect(page.getByText(command, { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Run the install command", exact: true }).click();
		await expect(page.getByText(`Sent to the terminal: ${command}`, { exact: true })).toBeVisible();
		expect(shell.sent).toContainEqual({ type: "input", data: `${command}\n` });
		expect(errors).toHaveLength(0);
	});

	test("what was said of a shell that ended goes when the next one is there", async ({ page }) => {
		const errors = watchPageErrors(page);
		const shell = await mockShell(page, {
			type: "ready",
			available: true,
			persistenceEnabled: false,
			persistenceAvailable: false,
			user: "ada",
		});
		await navigateAndWait(page, "/settings/terminal");
		const connection = page.getByText("Shell of ada, which ends when you leave this page", { exact: true });
		await expect(connection).toBeVisible();

		const ended = page.getByText("host terminal process exited", { exact: true });
		shell.socket.send(JSON.stringify({ type: "status", text: "host terminal process exited", level: "error" }));
		shell.socket.close();
		await expect(ended).toBeVisible();
		await expect(connection).toHaveCount(0);
		await expect(connection).toBeVisible();
		await expect(ended).toHaveCount(0);
		expect(shell.addresses).toHaveLength(2);
		expect(errors).toHaveLength(0);
	});

	test("a tab picked while the shell is away is opened with it", async ({ page }) => {
		const errors = watchPageErrors(page);
		const shell = await mockShell(page, PERSISTENT, [
			{ id: "@1", index: 0, name: "zsh", active: true },
			{ id: "@2", index: 1, name: "logs", active: false },
		]);
		await navigateAndWait(page, "/settings/terminal");
		const logs = page.getByRole("tab", { name: "1: logs", exact: true });
		await expect(logs).toBeVisible();

		shell.refuses = true;
		shell.socket.close();
		await expect(page.getByText("Connection lost. Connecting again…", { exact: true })).toBeVisible();
		await logs.click();
		const switching = page.getByText("Changing tab…", { exact: true });
		await expect(switching).toBeVisible();
		shell.refuses = false;
		await expect(page.getByText("Shell of ada, kept when you leave this page (tmux)", { exact: true })).toBeVisible();
		await expect(switching).toHaveCount(0);
		expect(shell.addresses.at(-1)).toContain("window=%402");
		expect(errors).toHaveLength(0);
	});

	test("a new tab is opened and shown, and the page still says so once the shell is there", async ({ page }) => {
		const errors = watchPageErrors(page);
		const shell = await mockShell(page, PERSISTENT, [{ id: "@1", index: 0, name: "zsh", active: true }]);
		await navigateAndWait(page, "/settings/terminal");
		await expect(page.getByRole("tab", { name: "0: zsh", exact: true })).toBeVisible();

		await page.getByRole("button", { name: "Open a tab", exact: true }).click();
		await expect(page.getByRole("tab", { name: "9: new", exact: true })).toHaveAttribute("aria-selected", "true");
		await expect.poll(() => shell.addresses.at(-1)).toContain("window=%409");
		await expect(page.getByText("Shell of ada, kept when you leave this page (tmux)", { exact: true })).toBeVisible();
		await expect(page.getByText("Tab opened", { exact: true })).toBeVisible();
		expect(errors).toHaveLength(0);
	});

	test("tabs of the host that arrive late stay out of a container", async ({ page }) => {
		const errors = watchPageErrors(page);
		const shell = await mockShell(page, PERSISTENT, [{ id: "@1", index: 0, name: "zsh", active: true }]);
		await navigateAndWait(page, "/settings/terminal");
		const tab = page.getByRole("tab", { name: "0: zsh", exact: true });
		await expect(tab).toBeVisible();

		let answer = () => undefined;
		shell.listAnswer = new Promise((resolve) => {
			answer = resolve;
		});
		// The page asks again every two seconds.
		await page.waitForRequest("**/api/terminal/windows");
		await page.getByRole("combobox", { name: "Runs on", exact: true }).selectOption("antre-sandbox-main");
		await expect(page.getByText(/^Shell in the container antre-sandbox-main/)).toBeVisible();
		const late = page.waitForEvent("requestfinished", (request) => request.url().endsWith("/api/terminal/windows"));
		answer();
		await late;
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await expect(tab).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Open a tab", exact: true })).toBeDisabled();
		expect(errors).toHaveLength(0);
	});

	test("a shell that cannot be opened says it once, in French", async ({ page }) => {
		const errors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockShell(page, { type: "ready", available: false, persistenceEnabled: false, persistenceAvailable: false });
		await navigateAndWait(page, "/settings/terminal");
		await expect(page.getByText("Aucun shell sur cette machine", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Redémarrer", exact: true })).toBeDisabled();
		await expect(page.locator("#terminalStatus")).toBeEmpty();
		expect(errors).toHaveLength(0);
	});

	test("Shift+Escape leaves the shell, and the page says so", async ({ page }) => {
		const errors = watchPageErrors(page);
		const shell = await mockShell(page, PERSISTENT, [{ id: "@1", index: 0, name: "zsh", active: true }]);
		await navigateAndWait(page, "/settings/terminal");
		const input = page.getByRole("textbox", { name: "Terminal input", exact: true });
		await expect(input).toBeFocused();
		await expect(input).toHaveAccessibleDescription(/leaves the terminal$/);
		await expect(page.getByText(/leaves the terminal$/)).toBeVisible();

		await page.keyboard.press("Tab");
		await expect(input).toBeFocused();
		await expect.poll(() => shell.sent.filter(({ type }) => type === "input").map(({ data }) => data)).toEqual(["\t"]);

		await page.keyboard.press("Shift+Escape");
		await expect(page.getByRole("combobox", { name: "Runs on", exact: true })).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(page.getByRole("tab", { name: "0: zsh", exact: true })).toBeFocused();
		expect(shell.sent.filter(({ type }) => type === "input")).toHaveLength(1);
		expect(errors).toHaveLength(0);
	});

	test("the tabs and the place of the shell can be read at every width, in French", async ({ page }) => {
		const errors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const shell = await mockShell(
			page,
			PERSISTENT,
			["zsh", "logs", "build"].map((name, index) => ({ id: `@${index}`, index, name, active: index === 0 })),
		);
		const place = page.getByRole("combobox", { name: "S’exécute sur", exact: true });
		for (const width of [320, 390, 820, 1280]) {
			await page.setViewportSize({ width, height: 900 });
			await navigateAndWait(page, "/settings/terminal");
			await expect(place).toHaveText(/Cette machine/);
			const cut = await place.evaluate((select) => {
				const { font, paddingLeft, paddingRight } = getComputedStyle(select);
				const pen = document.createElement("canvas").getContext("2d");
				pen.font = font;
				const room = select.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
				return pen.measureText("Cette machine").width > room;
			});
			expect(cut, `the machine is cut at ${width} px`).toBe(false);

			const tabs = page.getByRole("tablist", { name: "Onglets du terminal", exact: true });
			await expect(tabs.getByRole("tab")).toHaveCount(3);
			expect((await tabs.boundingBox()).width, `tabs at ${width} px`).toBeGreaterThan(200);
			await tabs.getByRole("tab", { name: "2: build", exact: true }).click();
			await tabs.getByRole("tab", { name: "0: zsh", exact: true }).click();
			await expect(page.getByRole("button", { name: "Ouvrir un onglet", exact: true })).toBeEnabled();
		}
		expect(shell.sent.filter(({ type }) => type === "switch_window")).toHaveLength(8);
		expect(errors).toHaveLength(0);
	});

	test("what the page says of the shell follows the language", async ({ page }) => {
		const errors = watchPageErrors(page);
		await mockShell(page, PERSISTENT, [
			{ id: "@1", index: 0, name: "zsh", active: true },
			{ id: "@2", index: 1, name: "logs", active: false },
		]);
		await navigateAndWait(page, "/settings/terminal");
		await page.getByRole("tab", { name: "1: logs", exact: true }).click();
		await expect(page.locator("#terminalStatus")).toHaveText("Tab changed");
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		await expect(page.locator("#terminalMeta")).toHaveText("Shell de ada, gardé quand vous quittez cette page (tmux)");
		await expect(page.locator("#terminalStatus")).toHaveText("Onglet changé");
		expect(errors).toHaveLength(0);
	});
});
