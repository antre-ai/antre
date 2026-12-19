const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { expect, test } = require("../base-test");
const { expectRpcOk, watchPageErrors } = require("../helpers");
const { bindProject, dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

function git(dir, ...args) {
	return execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
}

function configure(dir) {
	for (const [key, value] of [
		["user.email", "e2e@example.com"],
		["user.name", "E2E"],
		["commit.gpgsign", "false"],
		["core.hooksPath", "/nonexistent-hooks"],
	])
		git(dir, "config", key, value);
}

/** Make the bound project a repository on `branch`, with a bare `origin` that has `main`. */
function initRepository(directory, branch) {
	const origin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "antre-origin-")));
	git(origin, "init", "-q", "--bare", "-b", "main");
	git(directory, "init", "-q", "-b", "main");
	configure(directory);
	git(directory, "add", "-A");
	git(directory, "commit", "-q", "-m", "init");
	git(directory, "remote", "add", "origin", origin);
	git(directory, "push", "-q", "origin", "main");
	if (branch !== "main") git(directory, "switch", "-q", "-c", branch);
	return origin;
}

/** Answer one RPC method in the page instead of the server. */
async function answerRpc(page, method, payload) {
	await page.evaluate(
		({ method: wanted, payload: answer }) => {
			const state = window.__antre_modules.state;
			const ws = state.ws;
			const originalSend = ws.send.bind(ws);
			ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method === wanted) {
					const resolve = state.pending?.[parsed.id];
					if (typeof resolve === "function") {
						delete state.pending[parsed.id];
						resolve({ ok: true, payload: answer });
					}
					return;
				}
				originalSend(raw);
			};
		},
		{ method, payload },
	);
}

async function openGit(page) {
	await openPaneFromMenu(page, "Changes");
	await dock(page).getByRole("radio", { name: "Git", exact: true }).click();
	await expect(page.getByTestId("git-view")).toBeVisible();
}

const LONG = `${Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n")}\n`;

test.describe("Session git workflow", () => {
	let project = null;
	let origin = null;

	test.beforeEach(async ({ page }) => {
		await openChat(page);
		project = await bindProject(page, { "long.txt": LONG, "notes.md": "notes\n" });
	});

	test.afterEach(async ({ page }) => {
		await expectRpcOk(page, "sessions.patch", { key: "main", worktree_branch: null }).catch(() => undefined);
		await project?.unbind();
		if (origin) fs.rmSync(origin, { recursive: true, force: true });
		project = null;
		origin = null;
	});

	test("explains a session without a repository", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openGit(page);
		await expect(dock(page).getByText(/This session has no git repository/)).toBeVisible();
		await expect(dock(page).getByRole("button", { name: /^(Pick|Add) a project$/ })).toBeVisible();
		await expect(page.getByRole("button", { name: /^Git: / })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("stages files and hunks, then commits", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		const edited = LONG.replace("line 2\n", "line 2 edited\n").replace("line 28\n", "line 28 edited\n");
		fs.writeFileSync(path.join(project.directory, "long.txt"), edited);
		fs.writeFileSync(path.join(project.directory, "added.txt"), "new\n");
		await page.reload();
		await openChat(page);

		await expect(page.getByRole("button", { name: /^Git: antre\/e2e/ })).toBeVisible();
		await openGit(page);
		const unstaged = dock(page).getByRole("region", { name: "Changes", exact: true });
		const staged = dock(page).getByRole("region", { name: "Staged", exact: true });
		await expect(unstaged.getByRole("button", { name: "Modified long.txt", exact: true })).toBeVisible();

		await unstaged.getByRole("button", { name: "Stage added.txt", exact: true }).click();
		await expect(staged.getByRole("button", { name: "Added added.txt", exact: true })).toBeVisible();

		await unstaged.getByRole("button", { name: "Modified long.txt", exact: true }).click();
		const diff = page.getByTestId("git-diff");
		await expect(diff.getByRole("button", { name: /^Stage the hunk at line/ })).toHaveCount(2);
		await diff.getByRole("button", { name: /^Stage the hunk at line 2\d/ }).click();
		await expect(staged.getByRole("button", { name: "Modified long.txt", exact: true })).toBeVisible();
		expect(git(project.directory, "diff", "--cached", "--", "long.txt")).toContain("+line 28 edited");
		expect(git(project.directory, "diff", "--cached", "--", "long.txt")).not.toContain("+line 2 edited");

		await dock(page).getByRole("textbox", { name: "Commit message", exact: true }).fill("feat: stage one hunk");
		await dock(page).getByRole("button", { name: "Commit", exact: true }).click();
		await expect(page.getByText(/^Committed [0-9a-f]{7}$/)).toBeVisible();
		expect(git(project.directory, "log", "-1", "--format=%s").trim()).toBe("feat: stage one hunk");
		expect(git(project.directory, "show", "--stat", "--format=", "HEAD")).toContain("added.txt");
		await expect(staged).toHaveCount(0);
		await expect(unstaged.getByRole("button", { name: "Modified long.txt", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("keeps the keyboard in place when a file or a hunk leaves its list", async ({ page }) => {
		origin = initRepository(project.directory, "antre/e2e");
		const edited = LONG.replace("line 2\n", "line 2 edited\n").replace("line 28\n", "line 28 edited\n");
		fs.writeFileSync(path.join(project.directory, "long.txt"), edited);
		fs.writeFileSync(path.join(project.directory, "a.txt"), "a\n");
		fs.writeFileSync(path.join(project.directory, "b.txt"), "b\n");
		await page.reload();
		await openChat(page);
		await openGit(page);
		const unstaged = dock(page).getByRole("region", { name: "Changes", exact: true });
		const staged = dock(page).getByRole("region", { name: "Staged", exact: true });

		await unstaged.getByRole("button", { name: "Stage a.txt", exact: true }).press("Enter");
		await expect(unstaged.getByRole("button", { name: "Stage b.txt", exact: true })).toBeFocused();

		await unstaged.getByRole("button", { name: "Modified long.txt", exact: true }).click();
		const hunks = page.getByTestId("git-diff").getByRole("button", { name: /^Stage the hunk at line/ });
		await hunks.first().press("Enter");
		await expect(hunks).toHaveCount(1);
		await expect(hunks).toBeFocused();

		await unstaged.getByRole("button", { name: "Stage all", exact: true }).press("Enter");
		await expect(unstaged).toHaveCount(0);
		await expect(staged.getByRole("button", { name: "Added a.txt", exact: true })).toBeFocused();
	});

	test("cuts the long title of a hunk instead of widening the diff", async ({ page }) => {
		const code = (body) => `function ${"long_name_".repeat(20)}() {\n${"\tstep();\n".repeat(8)}\t${body}\n}\n`;
		const file = path.join(project.directory, "code.js");
		fs.writeFileSync(file, code("before();"));
		origin = initRepository(project.directory, "antre/e2e");
		fs.writeFileSync(file, code("after();"));
		await page.reload();
		await openChat(page);
		await openGit(page);
		await dock(page).getByRole("button", { name: "Modified code.js", exact: true }).click();
		const title = page.getByTestId("git-diff").getByText(/^@@ .*long_name_/);
		await expect(title).toBeVisible();
		await expect(dock(page).getByRole("button", { name: /^Stage the hunk at line/ })).toBeInViewport({ ratio: 1 });
	});

	test("shows the content of a new file as added lines", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		fs.writeFileSync(path.join(project.directory, "added.txt"), "first\nsecond\n");
		fs.writeFileSync(path.join(project.directory, "empty.txt"), "");
		fs.writeFileSync(path.join(project.directory, "image.bin"), Buffer.from([0, 1, 2]));
		await page.reload();
		await openChat(page);
		await openGit(page);
		const unstaged = dock(page).getByRole("region", { name: "Changes", exact: true });

		await unstaged.getByRole("button", { name: "Untracked added.txt", exact: true }).click();
		const diff = page.getByTestId("git-diff");
		await expect(diff.locator('[data-line="add"]')).toHaveText([/first$/, /second$/]);
		await unstaged.getByRole("button", { name: "Untracked empty.txt", exact: true }).click();
		await expect(dock(page).getByText("This file is empty.", { exact: true })).toBeVisible();
		await unstaged.getByRole("button", { name: "Untracked image.bin", exact: true }).click();
		await expect(dock(page).getByText("Binary file: stage it as a whole.", { exact: true })).toBeVisible();
		await expect(dock(page).getByText(/No line changes/)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("discards a file's unstaged changes after confirmation", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		const notes = path.join(project.directory, "notes.md");
		fs.writeFileSync(notes, "notes\nstaged\n");
		git(project.directory, "add", "notes.md");
		fs.writeFileSync(notes, "notes\nstaged\nnot staged\n");
		fs.writeFileSync(path.join(project.directory, "scratch.txt"), "scratch\n");
		await page.reload();
		await openChat(page);
		await openGit(page);
		const unstaged = dock(page).getByRole("region", { name: "Changes", exact: true });
		const staged = dock(page).getByRole("region", { name: "Staged", exact: true });
		await expect(unstaged.getByRole("button", { name: "Modified notes.md", exact: true })).toBeVisible();
		await expect(staged.getByRole("button", { name: "Discard the changes to notes.md" })).toHaveCount(0);

		await unstaged.getByRole("button", { name: "Delete scratch.txt", exact: true }).click();
		await expect(page.getByText(/Delete the new file scratch\.txt\?/)).toBeVisible();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(fs.existsSync(path.join(project.directory, "scratch.txt"))).toBe(true);

		await unstaged.getByRole("button", { name: "Delete scratch.txt", exact: true }).click();
		await page.getByRole("button", { name: "Delete the file", exact: true }).click();
		await expect(page.getByText("scratch.txt deleted", { exact: true })).toBeVisible();
		await expect(unstaged.getByRole("button", { name: "Untracked scratch.txt", exact: true })).toHaveCount(0);
		expect(fs.existsSync(path.join(project.directory, "scratch.txt"))).toBe(false);

		await unstaged.getByRole("button", { name: "Discard the changes to notes.md", exact: true }).click();
		await expect(page.getByText(/staged changes are kept/)).toBeVisible();
		await page.getByRole("button", { name: "Discard the changes", exact: true }).click();
		await expect(page.getByText("Changes to notes.md discarded", { exact: true })).toBeVisible();
		expect(fs.readFileSync(notes, "utf8")).toBe("notes\nstaged\n");
		await expect(staged.getByRole("button", { name: "Modified notes.md", exact: true })).toBeVisible();
		await expect(unstaged).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("puts one button forward at a time and says what the others wait for", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		fs.writeFileSync(path.join(project.directory, "notes.md"), "changed\n");
		await page.reload();
		await openChat(page);
		await openGit(page);
		const git = page.getByTestId("git-view");
		const main = git.locator(".an-btn--primary");
		const commitButton = git.getByRole("button", { name: "Commit", exact: true });
		await expect(main).toHaveText(["Push"]);
		await expect(commitButton).toBeDisabled();
		await expect(commitButton).toHaveAccessibleDescription("Stage a file first");

		await git.getByRole("button", { name: "Stage notes.md", exact: true }).click();
		await expect(main).toHaveText(["Commit"]);
		await expect(commitButton).toHaveAccessibleDescription("Write a commit message first");
		await git.getByRole("textbox", { name: "Commit message", exact: true }).fill("docs: change the notes");
		await commitButton.click();

		// Nothing left to commit: the form goes, and the push comes next.
		await expect(git.getByText("No changes: the working tree is clean.", { exact: true })).toBeVisible();
		await expect(git.getByRole("textbox", { name: "Commit message", exact: true })).toHaveCount(0);
		await expect(main).toHaveText(["Push"]);
		await git.getByRole("button", { name: "Push", exact: true }).click();
		await expect(git.getByText("Up to date", { exact: true })).toBeVisible();
		await expect(main).toHaveCount(0);
		await expect(git.getByRole("button", { name: "Push", exact: true })).toHaveAccessibleDescription(
			"Everything is pushed",
		);
		expect(pageErrors).toEqual([]);
	});

	test("asks in French whether to delete a new file or to give up changes", async ({ page }) => {
		origin = initRepository(project.directory, "antre/e2e");
		fs.writeFileSync(path.join(project.directory, "notes.md"), "changed\n");
		fs.writeFileSync(path.join(project.directory, "scratch.txt"), "scratch\n");
		await page.reload();
		await openChat(page);
		await openGit(page);
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		const git = page.getByTestId("git-view");

		await git.getByRole("button", { name: "Supprimer scratch.txt", exact: true }).click();
		const question = page.getByRole("alertdialog");
		await expect(question.getByRole("heading")).toHaveText("Supprimer le nouveau fichier scratch.txt\u00a0?");
		await expect(question.getByRole("button", { name: "Supprimer le fichier", exact: true })).toBeVisible();
		await question.getByRole("button", { name: "Annuler", exact: true }).click();

		await git.getByRole("button", { name: "Abandonner les modifications de notes.md", exact: true }).click();
		await expect(question.getByRole("button", { name: "Abandonner les modifications", exact: true })).toBeVisible();
		await question.getByRole("button", { name: "Annuler", exact: true }).click();
		expect(fs.existsSync(path.join(project.directory, "scratch.txt"))).toBe(true);
	});

	test("fills the commit message from the agent's draft", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		fs.writeFileSync(path.join(project.directory, "notes.md"), "notes, longer\n");
		git(project.directory, "add", "notes.md");
		await page.reload();
		await openChat(page);
		await openGit(page);
		await answerRpc(page, "git.draft", { title: "docs: expand the notes", body: "They were too short." });
		await dock(page).getByRole("button", { name: "Draft with the agent", exact: true }).click();
		await expect(dock(page).getByRole("textbox", { name: "Commit message", exact: true })).toHaveValue(
			"docs: expand the notes\n\nThey were too short.",
		);
		expect(git(project.directory, "log", "-1", "--format=%s").trim()).toBe("init");
		expect(pageErrors).toEqual([]);
	});

	test("waits for a draft the agent takes a minute to write", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		fs.writeFileSync(path.join(project.directory, "notes.md"), "notes, longer\n");
		git(project.directory, "add", "notes.md");
		await page.reload();
		await openChat(page);
		await openGit(page);
		await page.evaluate(() => {
			const state = window.__antre_modules.state;
			const originalSend = state.ws.send.bind(state.ws);
			state.ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method !== "git.draft") return originalSend(raw);
				window.__answerDraft = (payload) => state.pending[parsed.id]?.({ ok: true, payload });
			};
		});
		await page.clock.install();
		await dock(page).getByRole("button", { name: "Draft with the agent", exact: true }).click();
		await page.clock.fastForward(60_000);
		await page.evaluate(() => window.__answerDraft({ title: "docs: expand the notes", body: "" }));
		await expect(dock(page).getByRole("textbox", { name: "Commit message", exact: true })).toHaveValue(
			"docs: expand the notes",
		);
		expect(pageErrors).toEqual([]);
	});

	test("pushes only a session branch, on click", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "main");
		fs.writeFileSync(path.join(project.directory, "notes.md"), "changed\n");
		git(project.directory, "commit", "-q", "-am", "local change on main");
		await page.reload();
		await openChat(page);
		await openGit(page);
		await expect(dock(page).getByText(/This is a shared branch/)).toBeVisible();
		await expect(dock(page).getByRole("button", { name: "Push", exact: true })).toBeDisabled();

		git(project.directory, "switch", "-q", "-c", "antre/e2e");
		await dock(page).getByRole("button", { name: "Refresh", exact: true }).click();
		await expect(dock(page).getByText("Not pushed", { exact: true })).toBeVisible();
		expect(git(origin, "branch", "--list", "antre/e2e").trim()).toBe("");

		await dock(page).getByRole("button", { name: "Push", exact: true }).click();
		await expect(page.getByText("Pushed antre/e2e", { exact: true })).toBeVisible();
		expect(git(origin, "rev-parse", "antre/e2e").trim()).toBe(git(project.directory, "rev-parse", "HEAD").trim());
		await expect(dock(page).getByText("Up to date", { exact: true })).toBeVisible();
		expect(git(origin, "rev-parse", "main").trim()).not.toBe(git(project.directory, "rev-parse", "HEAD").trim());
		expect(pageErrors).toEqual([]);
	});

	test("rebases on the base branch and reports it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		fs.writeFileSync(path.join(project.directory, "mine.txt"), "mine\n");
		git(project.directory, "add", "mine.txt");
		git(project.directory, "commit", "-q", "-m", "mine");
		const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "antre-other-")));
		git(other, "clone", "-q", origin, ".");
		configure(other);
		fs.writeFileSync(path.join(other, "theirs.txt"), "theirs\n");
		git(other, "add", "theirs.txt");
		git(other, "commit", "-q", "-m", "theirs");
		git(other, "push", "-q", "origin", "main");
		fs.rmSync(other, { recursive: true, force: true });

		await page.reload();
		await openChat(page);
		await openGit(page);
		await dock(page).getByRole("button", { name: "Rebase on main", exact: true }).click();
		await expect(page.getByText("Rebased on origin/main", { exact: true })).toBeVisible();
		expect(fs.existsSync(path.join(project.directory, "theirs.txt"))).toBe(true);
		expect(git(project.directory, "log", "--format=%s", "-2").trim().split("\n")).toEqual(["mine", "theirs"]);
		expect(pageErrors).toEqual([]);
	});

	test("shows the pull request and its checks in the header", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		git(project.directory, "push", "-q", "-u", "origin", "antre/e2e");
		await page.reload();
		await openChat(page);
		await openGit(page);
		const panel = dock(page).getByRole("region", { name: "Pull request", exact: true });
		await expect(panel.getByText(/no GitHub 'origin' remote/)).toBeVisible();

		await answerRpc(page, "git.pr", {
			pr: {
				number: 42,
				url: "https://github.com/o/r/pull/42",
				title: "feat: e2e",
				state: "open",
				base: "main",
				headSha: "abc",
			},
			checks: {
				state: "failure",
				items: [
					{ name: "lint", state: "success", url: null },
					{ name: "test", state: "failure", url: "https://github.com/o/r/runs/1" },
				],
			},
			unavailable: null,
		});
		// Switching views remounts the panel, which reloads the pull request.
		await dock(page).getByRole("radio", { name: "Agent edits", exact: true }).click();
		await dock(page).getByRole("radio", { name: "Git", exact: true }).click();

		await expect(panel.getByRole("link", { name: "#42 feat: e2e", exact: true })).toHaveAttribute(
			"href",
			"https://github.com/o/r/pull/42",
		);
		await expect(panel.getByRole("list", { name: "Checks", exact: true }).getByRole("listitem")).toHaveCount(2);
		const chip = page.getByRole("button", { name: "Git: antre/e2e · #42 Open · checks failed", exact: true });
		await expect(chip).toBeVisible();
		// The pane leaves little room in the header: the branch is cut, the pull request is not.
		const cut = await chip.getByText("#42", { exact: true }).evaluate((badge) => {
			const button = badge.closest("button");
			return badge.getBoundingClientRect().right - button.getBoundingClientRect().right;
		});
		expect(cut).toBeLessThan(0);
		expect(pageErrors).toEqual([]);
	});

	test("keeps the last pull request asked for when the answers cross", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		git(project.directory, "push", "-q", "-u", "origin", "antre/e2e");
		await page.reload();
		await openChat(page);
		// Hold every `git.pr` request; the test answers them in the order it wants.
		await page.evaluate(() => {
			const state = window.__antre_modules.state;
			const originalSend = state.ws.send.bind(state.ws);
			window.__held = [];
			state.ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method !== "git.pr") return originalSend(raw);
				window.__held.push((title) => {
					state.pending[parsed.id]({
						ok: true,
						payload: {
							pr: {
								number: 42,
								url: "https://github.com/o/r/pull/42",
								title,
								state: "open",
								base: "main",
								headSha: "abc",
							},
							checks: null,
							unavailable: null,
						},
					});
					delete state.pending[parsed.id];
				});
			};
		});
		const held = () => page.evaluate(() => window.__held.length);
		await openGit(page);
		await expect.poll(held).toBe(1);
		await dock(page).getByRole("radio", { name: "Agent edits", exact: true }).click();
		await dock(page).getByRole("radio", { name: "Git", exact: true }).click();
		await expect.poll(held).toBe(2);

		const panel = dock(page).getByRole("region", { name: "Pull request", exact: true });
		await page.evaluate(() => window.__held[1]("asked last"));
		await expect(panel.getByRole("link", { name: "#42 asked last", exact: true })).toBeVisible();
		await page.evaluate(async () => {
			window.__held[0]("asked first");
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		});
		await expect(panel.getByRole("link")).toHaveText("#42 asked last");
		expect(pageErrors).toEqual([]);
	});

	test("follows the pull request: auto-fix switch, review comments and wrap-up", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		git(project.directory, "push", "-q", "-u", "origin", "antre/e2e");
		await page.reload();
		await openChat(page);
		await openGit(page);
		// Stand in for GitHub: `git.pr` reflects the switch and the pull request state.
		await page.evaluate(() => {
			const state = window.__antre_modules.state;
			const originalSend = state.ws.send.bind(state.ws);
			window.__pr = { autofix: false, state: "open", toggles: [], archived: [] };
			const answer = (id, payload) => {
				const resolve = state.pending?.[id];
				if (typeof resolve === "function") {
					delete state.pending[id];
					resolve({ ok: true, payload });
				}
			};
			const pull = () => ({
				number: 42,
				url: "https://github.com/o/r/pull/42",
				title: "feat: e2e",
				state: window.__pr.state,
				base: "main",
				headSha: "abc",
				conflicted: window.__pr.state === "open",
			});
			const watch = () => ({
				number: 42,
				url: "https://github.com/o/r/pull/42",
				autofix: window.__pr.autofix,
				status: window.__pr.state,
				wakes: 0,
			});
			state.ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method === "git.pr") {
					answer(parsed.id, {
						pr: pull(),
						checks: { state: "success", items: [{ name: "test", state: "success", url: null }] },
						comments: [
							{
								id: 3,
								kind: "inline",
								author: "reviewer",
								body: "Rename this function.",
								path: "src/lib.rs",
								line: 12,
								url: "https://github.com/o/r/pull/42#discussion_r3",
								createdAt: "2026-12-01T10:00:00Z",
								changesRequested: false,
							},
							{
								id: 9,
								kind: "conversation",
								author: "me",
								body: "Renamed in abc1234.\n\n<!-- antre:agent -->",
								path: null,
								line: null,
								url: "https://github.com/o/r/pull/42#issuecomment-9",
								createdAt: "2026-12-01T10:05:00Z",
								changesRequested: false,
							},
						],
						watch: watch(),
						unavailable: null,
					});
					return;
				}
				if (parsed?.method === "git.pr.autofix") {
					window.__pr.autofix = parsed.params.enabled;
					window.__pr.toggles.push(parsed.params.enabled);
					answer(parsed.id, watch());
					return;
				}
				if (parsed?.method === "sessions.patch" && parsed.params.archived) {
					window.__pr.archived.push(parsed.params.key);
					answer(parsed.id, { ok: true });
					return;
				}
				originalSend(raw);
			};
		});
		await dock(page).getByRole("radio", { name: "Agent edits", exact: true }).click();
		await dock(page).getByRole("radio", { name: "Git", exact: true }).click();
		const panel = dock(page).getByRole("region", { name: "Pull request", exact: true });

		await expect(panel.getByRole("alert")).toHaveText(
			"This pull request has conflicts with main. Turn on Auto-fix, or ask the agent to solve them.",
		);
		const comments = panel.getByRole("list", { name: "Review comments", exact: true });
		await expect(comments.getByRole("listitem")).toHaveCount(2);
		await expect(comments.getByText("src/lib.rs:12", { exact: true })).toBeVisible();
		await expect(comments.getByText("Agent", { exact: true })).toBeVisible();
		await expect(comments.getByText("Renamed in abc1234.", { exact: true })).toBeVisible();

		const autofix = panel.getByRole("switch", { name: "Auto-fix", exact: true });
		await expect(autofix).not.toBeChecked();
		await autofix.click();
		await expect(autofix).toBeChecked();
		await expect(panel.getByText(/^On: the agent fixes CI failures/)).toBeVisible();
		await expect(panel.getByRole("alert")).toHaveText("This pull request has conflicts with main.");
		expect(await page.evaluate(() => window.__pr.toggles)).toEqual([true]);

		await page.evaluate(() => {
			window.__pr.state = "merged";
		});
		await dock(page).getByRole("radio", { name: "Agent edits", exact: true }).click();
		await dock(page).getByRole("radio", { name: "Git", exact: true }).click();
		await expect(
			panel.getByText("Pull request #42 was merged. The session's work is done.", { exact: true }),
		).toBeVisible();
		await expect(panel.getByRole("switch", { name: "Auto-fix", exact: true })).toHaveCount(0);
		await panel.getByRole("button", { name: "Archive the session", exact: true }).click();
		await expect(panel.getByRole("status")).toHaveText("Session archived");
		await expect(panel.getByRole("button", { name: "Archive the session", exact: true })).toHaveCount(0);
		expect(await page.evaluate(() => window.__pr.archived)).toEqual(["main"]);
		expect(pageErrors).toEqual([]);
	});

	test("discards the session worktree after confirmation", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "main");
		const worktree = path.join(project.directory, ".antre-worktrees", "main");
		git(project.directory, "worktree", "add", "-q", "-b", "antre/main", worktree);
		await expectRpcOk(page, "sessions.patch", { key: "main", worktree_branch: "antre/main" });
		await page.reload();
		await openChat(page);
		await openGit(page);
		await expect(dock(page).getByText("Worktree", { exact: true })).toBeVisible();

		await dock(page).getByRole("button", { name: "Worktree actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Discard the worktree and its branch", exact: true }).click();
		await page.getByRole("button", { name: "Discard", exact: true }).click();
		await expect(page.getByText("Worktree and branch discarded", { exact: true })).toBeVisible();
		expect(fs.existsSync(worktree)).toBe(false);
		expect(git(project.directory, "branch", "--list", "antre/main").trim()).toBe("");
		await expect(dock(page).getByText(/This is a shared branch/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
