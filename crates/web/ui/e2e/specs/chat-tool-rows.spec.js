const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

async function toolCall(page, { runId, id, name, args, result }) {
	await chatEvent(page, { state: "tool_call_start", runId, toolCallId: id, toolName: name, arguments: args });
	await chatEvent(page, {
		state: "tool_call_end",
		runId,
		toolCallId: id,
		toolName: name,
		arguments: args,
		success: true,
		result,
	});
}

/** Record what the page copies instead of touching the system clipboard. */
async function captureClipboard(page) {
	await page.evaluate(() => {
		window.__copied = [];
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				writeText: (text) => {
					window.__copied.push(text);
					return Promise.resolve();
				},
			},
		});
	});
}

const lastCopied = (page) => page.evaluate(() => window.__copied.at(-1));

async function seedGroup(page) {
	const runId = "run-rows";
	await toolCall(page, {
		runId,
		id: "e1",
		name: "exec",
		args: { command: "git status --short", description: "List changed files" },
		result: { stdout: " M src/lib.rs\n M src/main.rs\n", stderr: "", exit_code: 0 },
	});
	await toolCall(page, {
		runId,
		id: "e2",
		name: "exec",
		args: { command: "cargo fmt --all -- --check" },
		result: { stdout: "", stderr: "", exit_code: 0 },
	});
	await toolCall(page, {
		runId,
		id: "r1",
		name: "Read",
		args: { file_path: "/repo/src/lib.rs" },
		result: { content: "pub fn answer() -> u32 {\n    42\n}", total_lines: 3 },
	});
	await chatEvent(page, {
		state: "final",
		runId,
		text: "Done.",
		messageIndex: 991201,
		model: "test-model",
		provider: "test-provider",
	});
	const group = page.getByTestId("tool-group");
	await group.getByTestId("tool-group-toggle").click();
	return group;
}

/** Height of each row header, and the gap between each label and its chevron. */
function rowGeometry(group) {
	return group.evaluate((el) =>
		[...el.querySelectorAll(".tool-group-body > .tool-card > [data-testid=tool-toggle]")].map((header) => {
			const text =
				header.querySelector(".tool-card-label") ||
				header.querySelector(".tool-card-target") ||
				header.querySelector(".tool-card-verb");
			const chevron = header.querySelector("[aria-hidden=true]");
			if (!(text && chevron)) throw new Error("row parts missing");
			return {
				// Fractional font metrics make a 36px row measure 36.00001.
				height: Math.round(header.getBoundingClientRect().height),
				chevronGap: chevron.getBoundingClientRect().left - text.getBoundingClientRect().right,
			};
		}),
	);
}

test.describe("Compact tool rows", () => {
	test.beforeEach(async ({ page }, testInfo) => {
		await page.emulateMedia({ colorScheme: testInfo.title.includes("(dark)") ? "dark" : "light" });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	for (const theme of ["light", "dark"]) {
		test(`rows are one short line with their description and a chevron (${theme})`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
			const group = await seedGroup(page);

			const described = page.locator("#tool-run-rows-e1");
			const rowTitle = (id) => page.locator(`#tool-run-rows-${id}`).getByTestId("tool-toggle");
			await expect(rowTitle("e1")).toHaveText("List changed files");
			await expect(rowTitle("e2")).toHaveText(/cargo fmt --all -- --check$/);
			await expect(rowTitle("r1")).toHaveText(/\/repo\/src\/lib\.rs$/);
			// The row is its only button: its menu opens with a right click or a long press.
			await expect(group.locator(".tool-card").getByRole("button")).toHaveCount(3);

			const rows = await rowGeometry(group);
			expect(rows).toHaveLength(3);
			for (const row of rows) {
				expect(row.height).toBeLessThanOrEqual(32);
				expect(row.chevronGap).toBeGreaterThanOrEqual(0);
				expect(row.chevronGap).toBeLessThan(12);
			}
			const rowBackground = await described.evaluate((el) => getComputedStyle(el).backgroundColor);
			expect(rowBackground).toBe("rgba(0, 0, 0, 0)");
			expect(pageErrors).toEqual([]);
		});
	}

	test("a thought between calls is a full row lined up with them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-thoughts";
		for (const [index, description] of ["Download the package", "Inspect its contents", "Read the result"].entries()) {
			await chatEvent(page, { state: "thinking", runId });
			await chatEvent(page, { state: "thinking_text", runId, text: `Thought ${index}` });
			await toolCall(page, {
				runId,
				id: `t${index}`,
				name: "exec",
				args: { command: "true", description },
				result: { stdout: "", stderr: "", exit_code: 0 },
			});
		}
		await chatEvent(page, { state: "final", runId, text: "Done.", messageIndex: 991301 });
		const group = page.getByTestId("tool-group");
		await group.getByTestId("tool-group-toggle").click();
		await expect(group.getByTestId("reasoning").first()).toBeVisible();

		const rows = await group.locator(".tool-group-body").evaluate((body) => {
			const start = (element) => Math.round(element.getBoundingClientRect().left);
			return {
				width: body.clientWidth,
				widths: [...body.children].map((row) => Math.round(row.getBoundingClientRect().width)),
				starts: [...body.querySelectorAll(".msg-reasoning-label, .tool-card-label")].map(start),
			};
		});
		expect(new Set(rows.widths)).toEqual(new Set([rows.width]));
		expect(new Set(rows.starts).size).toBe(1);
		expect(pageErrors).toEqual([]);
	});

	test("an expanded command copies the command and the output separately", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await seedGroup(page);
		await captureClipboard(page);
		const row = page.locator("#tool-run-rows-e1");
		await row.getByTestId("tool-toggle").click();

		const input = row.getByTestId("tool-input");
		await expect(input).toContainText("$ git status --short");
		const copyCommand = input.getByRole("button", { name: "Copy command", exact: true });
		await copyCommand.click();
		expect(await lastCopied(page)).toBe("git status --short");
		await expect(input.getByRole("button", { name: "Copied", exact: true })).toBeVisible();

		const output = row.getByTestId("tool-output");
		await output.hover();
		const copyOutput = output.getByRole("button", { name: "Copy output", exact: true });
		await expect(copyOutput).toBeVisible();
		await copyOutput.click();
		expect(await lastCopied(page)).toBe(" M src/lib.rs\n M src/main.rs");
		await expect(copyCommand).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("an expanded read copies the path and the content separately", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await seedGroup(page);
		await captureClipboard(page);
		const row = page.locator("#tool-run-rows-r1");
		await row.getByTestId("tool-toggle").click();

		await row.getByRole("button", { name: "Copy the path", exact: true }).click();
		expect(await lastCopied(page)).toBe("/repo/src/lib.rs");
		await row.getByTestId("tool-output").hover();
		await row.getByRole("button", { name: "Copy the content", exact: true }).click();
		expect(await lastCopied(page)).toBe("pub fn answer() -> u32 {\n    42\n}");
		expect(pageErrors).toEqual([]);
	});

	test("rows stay one line and inside the screen on a phone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 375, height: 812 });
		const group = await seedGroup(page);
		// Phones keep rows a little taller, to tap them.
		for (const row of await rowGeometry(group)) expect(row.height).toBeLessThanOrEqual(36);

		const row = page.locator("#tool-run-rows-e1");
		await row.getByTestId("tool-toggle").click();
		const overflow = await group.evaluate((el) => el.scrollWidth - el.clientWidth);
		expect(overflow).toBeLessThanOrEqual(0);
		await expect(row.getByRole("button", { name: "Copy command", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a command that ends badly says so on its folded row and on its group", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-exit";
		await toolCall(page, {
			runId,
			id: "ok",
			name: "exec",
			args: { command: "true" },
			result: { stdout: "", stderr: "", exit_code: 0 },
		});
		await toolCall(page, {
			runId,
			id: "bad",
			name: "exec",
			args: { command: "npm test" },
			result: { stdout: "\u001b[31mFAIL\u001b[0m math.test.ts", stderr: "", exit_code: 2 },
		});
		await chatEvent(page, { state: "final", runId, text: "Done.", messageIndex: 991401 });
		const group = page.getByTestId("tool-group");
		await expect(group.getByTestId("tool-group-toggle")).toHaveText("Ran 2 commands1 failed");
		await expect(group.getByTestId("tool-group-toggle")).toHaveAttribute("aria-expanded", "false");
		await group.getByTestId("tool-group-toggle").click();

		const row = page.locator("#tool-run-exit-bad");
		await expect(row.getByTestId("tool-body")).toBeHidden();
		await expect(row.getByTestId("tool-toggle").getByText("exit 2", { exact: true })).toBeVisible();
		await expect(page.locator("#tool-run-exit-ok").getByTestId("tool-toggle")).not.toContainText("exit");

		await captureClipboard(page);
		await row.getByTestId("tool-toggle").click();
		const output = row.getByTestId("tool-output");
		await expect(output.locator("pre")).toHaveText("FAIL math.test.ts");
		await output.hover();
		await output.getByRole("button", { name: "Copy output", exact: true }).click();
		expect(await lastCopied(page)).toBe("FAIL math.test.ts");
		expect(pageErrors).toEqual([]);
	});
});
