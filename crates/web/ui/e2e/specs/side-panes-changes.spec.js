const path = require("node:path");
const fs = require("node:fs");
const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { bindProject, dock, openChat, openPaneFromMenu, recordAgentEdit } = require("../side-panes-helpers");

/** Capture outgoing `chat.send` texts and answer them locally. */
async function captureChatSends(page) {
	await page.evaluate(() => {
		const state = window.__antre_modules.state;
		const ws = state.ws;
		const originalSend = ws.send.bind(ws);
		window.__panesSent = [];
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			if (parsed?.method === "chat.send") {
				window.__panesSent.push(parsed.params.text);
				const resolve = state.pending?.[parsed.id];
				if (typeof resolve === "function") {
					delete state.pending[parsed.id];
					resolve({ ok: true, payload: { runId: "panes-run" } });
				}
				return;
			}
			originalSend(raw);
		};
	});
}

test.describe("Changes pane", () => {
	let project = null;

	test.beforeEach(async ({ page }) => {
		await openChat(page);
		project = await bindProject(page, { "notes/plan.txt": "one\nTWO\nthree\n", "kept.txt": "same\n" });
		recordAgentEdit(path.join(project.directory, "notes/plan.txt"), "one\ntwo\nthree\n");
		recordAgentEdit(path.join(project.directory, "kept.txt"), "same\n");
		recordAgentEdit(path.join(project.directory, "created.txt"), null);
		fs.writeFileSync(path.join(project.directory, "created.txt"), "brand new\n");
	});

	test.afterEach(async () => {
		await project?.unbind();
		project = null;
	});

	test("lists the session's changed files and shows their diff", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Changes");
		const list = dock(page).getByRole("list", { name: "Changed files", exact: true });
		const plan = list.getByRole("button", { name: /^Modified notes\/plan\.txt/ });
		await expect(plan).toContainText("+1 −1");
		await expect(list.getByRole("button", { name: /^Added created\.txt/ })).toContainText("+1 −0");
		await expect(list.getByRole("button", { name: /^\w+ kept\.txt/ })).toHaveCount(0);

		await plan.click();
		const diff = page.getByTestId("changes-diff");
		await expect(diff.locator('[data-line="del"]')).toContainText("two");
		await expect(diff.locator('[data-line="add"]')).toContainText("TWO");
		expect(pageErrors).toEqual([]);
	});

	test("sends line comments to the agent in one message", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await captureChatSends(page);
		await openPaneFromMenu(page, "Changes");
		await dock(page)
			.getByRole("button", { name: /^Modified notes\/plan\.txt/ })
			.click();
		await dock(page).getByRole("button", { name: "Comment on line 2", exact: true }).click();
		await dock(page).getByRole("textbox", { name: "Comment on line 2", exact: true }).fill("Keep it lowercase");
		await dock(page).getByRole("button", { name: "Add comment", exact: true }).click();
		await expect(dock(page).getByText("1 comment not sent", { exact: true })).toBeVisible();

		await dock(page).getByRole("button", { name: "Send comment to agent", exact: true }).click();
		await expect.poll(() => page.evaluate(() => window.__panesSent)).toHaveLength(1);
		const [text] = await page.evaluate(() => window.__panesSent);
		expect(text).toContain("**notes/plan.txt** line 2");
		expect(text).toContain("> TWO");
		expect(text).toContain("Keep it lowercase");
		await expect(dock(page).getByText("1 comment not sent", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("comments a deleted line, from its old number", async ({ page }) => {
		await openPaneFromMenu(page, "Changes");
		await dock(page)
			.getByRole("button", { name: /^Modified notes\/plan\.txt/ })
			.click();
		const deleted = page.getByTestId("changes-diff").locator('[data-line="del"]');
		await deleted.getByRole("button", { name: "Comment on deleted line 2", exact: true }).click();
		const field = dock(page).getByRole("textbox", { name: "Comment on deleted line 2", exact: true });
		await expect(field).toBeFocused();

		// The form and the comment go away: the keyboard stays on the line.
		await field.press("Escape");
		await expect(field).toHaveCount(0);
		const number = deleted.getByRole("button", { name: "Comment on deleted line 2", exact: true });
		await expect(number).toBeFocused();
		await number.press("Enter");
		await field.fill("Keep this line");
		await field.press("ControlOrMeta+Enter");
		await expect(dock(page).getByText("Keep this line", { exact: true })).toBeVisible();
		await expect(number).toBeFocused();
		await dock(page).getByRole("button", { name: "Remove comment", exact: true }).click();
		await expect(dock(page).getByText("Keep this line", { exact: true })).toHaveCount(0);
		await expect(number).toBeFocused();
	});

	test("opens a file's diff from the Files pane", async ({ page }) => {
		await openPaneFromMenu(page, "Files");
		const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
		await tree.getByRole("button", { name: "notes", exact: true }).click();
		await tree.getByRole("button", { name: /plan\.txt/ }).click();
		await page.getByTestId("file-viewer").getByRole("button", { name: "Open diff", exact: true }).click();
		await expect(dock(page).getByRole("tab", { name: "Changes", exact: true })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await expect(page.getByTestId("changes-diff").locator('[data-line="add"]')).toContainText("TWO");
	});
});
