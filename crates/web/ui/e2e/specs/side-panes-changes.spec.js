const path = require("node:path");
const fs = require("node:fs");
const { mockRpcs } = require("../account-mocks");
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

/** The diff of a file whose function starts at `first`, with its last line deleted or changed. */
function diffAt(first, { changed = true } = {}) {
	const lines = [
		{ kind: "context", oldLine: 40, newLine: first, text: "\tconst changed = files;" },
		{ kind: "del", oldLine: 41, newLine: null, text: "\treturn changed.length;" },
		...(changed ? [{ kind: "add", oldLine: null, newLine: first + 1, text: "\treturn changed.size;" }] : []),
	];
	return { kind: "text", path: "app.ts", status: "modified", hunks: [{ oldStart: 40, newStart: first, lines }] };
}

/** One changed file, `app.ts`, whose diff is what `state.diff` says. The agent ends a turn with `endTurn`. */
async function openMockedChanges(page, state, locale = "en") {
	const file = { path: "app.ts", absolutePath: "/work/app.ts", status: "modified", additions: 1, deletions: 1 };
	const rpc = await mockRpcs(page, {
		"changes.list": { files: [{ ...file, binary: false }] },
		"changes.diff": () => state.diff,
	});
	await page.reload();
	await openChat(page);
	await openPaneFromMenu(page, "Changes");
	await dock(page)
		.getByRole("button", { name: /^Modified app\.ts/ })
		.click();
	await page.evaluate((name) => window.__antre_modules.i18n.setLocale(name), locale);
	const endTurn = async () => {
		const reads = rpc.params("changes.diff").length;
		rpc.emit("chat", { sessionKey: "main", state: "final", runId: `run-${reads}`, text: "done" });
		await expect.poll(() => rpc.params("changes.diff").length).toBe(reads + 1);
	};
	return { endTurn };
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
		await dock(page).getByRole("button", { name: "Add the comment", exact: true }).click();
		await expect(dock(page).getByText("1 comment not sent", { exact: true })).toBeVisible();

		await dock(page).getByRole("button", { name: "Send the comment to the agent", exact: true }).click();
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
		await dock(page).getByRole("button", { name: "Delete the comment", exact: true }).click();
		await expect(dock(page).getByText("Keep this line", { exact: true })).toHaveCount(0);
		await expect(number).toBeFocused();
	});

	test("a comment being written outlives a turn of the agent, and follows its line", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const state = { diff: diffAt(40) };
		const { endTurn } = await openMockedChanges(page, state);
		await dock(page).getByRole("button", { name: "Comment on line 41", exact: true }).click();
		const field = dock(page).getByRole("textbox", { name: "Comment on line 41", exact: true });
		await expect(field).toBeFocused();
		await page.keyboard.type("Keep the ");

		state.diff = diffAt(70);
		await endTurn();
		await page.keyboard.type("length");
		await expect(field).toHaveValue("Keep the length");
		await expect(page.locator("#chatInput")).toHaveValue("");

		await field.press("ControlOrMeta+Enter");
		await expect(dock(page).getByRole("button", { name: "Comment on line 71", exact: true })).toBeFocused();
		const note = page.getByTestId("changes-diff").locator("tr", { hasText: "Keep the length" });
		await expect(note).toHaveCount(1);
		expect(await note.evaluate((row) => row.previousElementSibling.textContent)).toContain("return changed.size;");
		expect(pageErrors).toEqual([]);
	});

	test("keeps in French a comment whose line is gone, and asks before giving it up", async ({ page }) => {
		const state = { diff: diffAt(40) };
		const { endTurn } = await openMockedChanges(page, state, "fr");
		const pane = page.getByTestId("side-dock");
		await pane.getByRole("button", { name: "Commenter la ligne 41", exact: true }).click();
		await pane.getByRole("textbox").fill("Garder la longueur");
		await pane.getByRole("button", { name: "Ajouter le commentaire", exact: true }).click();

		state.diff = diffAt(40, { changed: false });
		await endTurn();
		await expect(pane.getByText("Sur la ligne 41, qui n’est plus dans ce diff\u00a0:", { exact: true })).toBeVisible();
		await expect(pane.getByText("Garder la longueur", { exact: true })).toBeVisible();

		await pane.getByRole("button", { name: "Abandonner", exact: true }).click();
		const question = page.getByRole("alertdialog");
		await expect(question.getByRole("heading")).toHaveText("Abandonner 1 commentaire\u00a0?");
		await question.getByRole("button", { name: "Annuler", exact: true }).click();
		await expect(pane.getByText("Garder la longueur", { exact: true })).toBeVisible();
		await pane.getByRole("button", { name: "Abandonner", exact: true }).click();
		await question.getByRole("button", { name: "Abandonner", exact: true }).click();
		await expect(pane.getByText("Garder la longueur", { exact: true })).toHaveCount(0);
	});

	test("gives back the text of a comment given up on its own line only", async ({ page }) => {
		await openMockedChanges(page, { diff: diffAt(40) });
		const number = (line) => dock(page).getByRole("button", { name: `Comment on line ${line}`, exact: true });
		const field = dock(page).getByRole("textbox");
		await number(41).click();
		await field.fill("About the size");
		await field.press("Escape");
		await number(40).click();
		await expect(field).toHaveValue("");
		await field.press("Escape");

		await number(41).click();
		await field.fill("About the size");
		await field.press("Escape");
		await number(41).click();
		await expect(field).toHaveValue("About the size");
	});

	test("a finger comments a line from anywhere on it", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 780 });
		await openPaneFromMenu(page, "Changes");
		await dock(page)
			.getByRole("button", { name: /^Modified notes\/plan\.txt/ })
			.click();
		const diff = page.getByTestId("changes-diff");
		const lines = diff.locator("[data-line]");
		await expect(lines).toHaveCount(4);
		const heights = await lines.evaluateAll((rows) =>
			rows.map((row) => Math.round(row.getBoundingClientRect().height)),
		);
		expect(heights).toEqual([18, 18, 18, 18]);

		await lines.filter({ hasText: "TWO" }).getByRole("cell").last().click();
		await expect(dock(page).getByRole("textbox", { name: "Comment on line 2", exact: true })).toBeFocused();
	});

	test("reads the diff again when the file changed, from the button of the pane", async ({ page }) => {
		await openPaneFromMenu(page, "Changes");
		await expect(dock(page).getByText(/^\d+ changed files$/)).toBeVisible();
		await dock(page)
			.getByRole("button", { name: /^Modified notes\/plan\.txt/ })
			.click();
		const added = page.getByTestId("changes-diff").locator('[data-line="add"]');
		await expect(added).toContainText("TWO");
		fs.writeFileSync(path.join(project.directory, "notes/plan.txt"), "one\nSECOND\nthree\n");
		await dock(page).getByRole("button", { name: "Refresh", exact: true }).click();
		await expect(added).toContainText("SECOND");
	});

	test("keeps the button on the line of the views in a narrow pane, in French", async ({ page }) => {
		await openPaneFromMenu(page, "Changes");
		const handle = dock(page).getByRole("separator", { name: "Resize the panes", exact: true });
		const narrowest = await handle.getAttribute("aria-valuemin");
		await expect(async () => {
			await handle.press("ArrowRight");
			expect(await handle.getAttribute("aria-valuenow")).toBe(narrowest);
		}).toPass();
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));

		const pane = page.getByTestId("side-dock");
		await expect(pane.getByText(/^\d+ fichiers modifiés$/)).toBeVisible();
		const git = await pane.getByRole("radio", { name: "Git", exact: true }).boundingBox();
		const refresh = await pane.getByRole("button", { name: "Actualiser", exact: true }).boundingBox();
		expect(Math.abs(git.y + git.height / 2 - refresh.y - refresh.height / 2)).toBeLessThanOrEqual(1);
	});

	test("offers to try again when the list cannot be read", async ({ page }) => {
		await page.evaluate(() => {
			const state = window.__antre_modules.state;
			const originalSend = state.ws.send.bind(state.ws);
			state.ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method !== "changes.list" || window.__listWorks) return originalSend(raw);
				state.pending[parsed.id]({ ok: false, error: { code: "UNAVAILABLE", message: "No answer" } });
				delete state.pending[parsed.id];
			};
		});
		await openPaneFromMenu(page, "Changes");
		await expect(dock(page).getByRole("alert")).toBeVisible();
		await expect(dock(page).getByText("Loading…", { exact: true })).toHaveCount(0);
		await page.evaluate(() => {
			window.__listWorks = true;
		});
		await dock(page).getByRole("button", { name: "Retry", exact: true }).click();
		await expect(dock(page).getByRole("list", { name: "Changed files", exact: true })).toBeVisible();
		await expect(dock(page).getByRole("alert")).toHaveCount(0);
	});

	test("opens a file's diff from the Files pane", async ({ page }) => {
		await openPaneFromMenu(page, "Files");
		const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
		await tree.getByRole("button", { name: "notes", exact: true }).click();
		await tree.getByRole("button", { name: "plan.txt Modified", exact: true }).click();
		await page.getByTestId("file-viewer").getByRole("button", { name: "View the diff", exact: true }).click();
		await expect(dock(page).getByRole("tab", { name: "Changes", exact: true })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await expect(page.getByTestId("changes-diff").locator('[data-line="add"]')).toContainText("TWO");
	});
});
