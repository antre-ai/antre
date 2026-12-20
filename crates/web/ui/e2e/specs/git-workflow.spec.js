const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { expect, test } = require("../base-test");
const { expectRpcOk, watchPageErrors } = require("../helpers");
const { bindProject, dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");
const { FROM_SERVER, holdRpc, mockRpcs } = require("../mock-rpc");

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

async function openGit(page) {
	await openPaneFromMenu(page, "Changes");
	await dock(page).getByRole("radio", { name: "Git", exact: true }).click();
	await expect(page.getByTestId("git-view")).toBeVisible();
}

const REPO = {
	root: "/work/app",
	worktree: true,
	base: "main",
	shared: false,
	hasOrigin: true,
	remote: { host: "github.com", owner: "o", repo: "r", https: true },
	branch: "antre/e2e",
	head: "abc",
	upstream: "origin/antre/e2e",
	ahead: 0,
	behind: 0,
	files: [],
};
const NO_PULL = { pr: null, checks: null, comments: [], watch: null, unavailable: null };

function pullRequest(number, state) {
	const url = `https://github.com/o/r/pull/${number}`;
	return {
		...NO_PULL,
		pr: { number, url, title: "feat: e2e", state, base: "main", headSha: "abc", conflicted: false },
	};
}

/** The Git view of a repository the test describes: `handlers` answer the RPCs. */
async function openMockedGit(page, handlers) {
	const rpc = await mockRpcs(page, { "git.status": { repo: REPO }, "git.pr": NO_PULL, ...handlers });
	await page.reload();
	await openChat(page);
	await openGit(page);
	return rpc;
}

const LONG = `${Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join("\n")}\n`;

test.describe("Session git workflow", () => {
	let project = null;
	let origin = null;

	test.beforeEach(async ({ page }) => {
		await mockRpcs(page);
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

	test("a commit that a hook refuses says all of what the hook answered", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const staged = [{ path: "long.txt", staged: "modified", unstaged: null, untracked: false, conflicted: false }];
		const answer = "husky - pre-commit hook\nsrc/app.ts: 'total' is not defined\nhusky - exited with code 1";
		await openMockedGit(page, {
			"git.status": { repo: { ...REPO, files: staged } },
			"git.commit": { __error: { code: "INTERNAL", message: answer } },
		});
		await dock(page).getByRole("textbox", { name: "Commit message", exact: true }).fill("feat: total");
		await dock(page).getByRole("button", { name: "Commit", exact: true }).click();
		const refusal = page.getByRole("alert").filter({ hasText: "pre-commit hook" });
		await expect(refusal.getByText("Could not commit the staged changes", { exact: true })).toBeVisible();
		const answered = refusal.getByText("src/app.ts: 'total' is not defined");
		await expect(answered).toBeHidden();
		await refusal.getByText("Details", { exact: true }).click();
		await expect(answered).toBeVisible();
		await expect(page.getByTestId("toast")).toHaveCount(0);
		await refusal.getByRole("button", { name: "Dismiss", exact: true }).click();
		await expect(refusal).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("each refusal of the Git view says what failed, and why", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const refused = { __error: { code: "INTERNAL", message: "index.lock exists" } };
		const files = [{ path: "long.txt", staged: null, unstaged: "modified", untracked: false, conflicted: false }];
		await openMockedGit(page, {
			"git.status": { repo: { ...REPO, files, ahead: 1 } },
			"git.stage": refused,
			"git.diff": refused,
			"git.rebase": refused,
			"git.push": refused,
		});
		const git = page.getByTestId("git-view");
		const press = (name) => git.getByRole("button", { name, exact: true }).click();
		const says = (sentence) =>
			expect(page.getByRole("alert").filter({ hasText: `${sentence}: index.lock exists` })).toBeVisible();

		await press("Stage long.txt");
		await says("Could not stage the changes");
		await press("Modified long.txt");
		await says("Could not show the changes to this file");
		await press("Rebase on main");
		await says("Could not rebase on main");
		await press("Push");
		await says("Could not push antre/e2e");
		await expect(git.getByText("Could not push antre/e2e: index.lock exists", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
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
		await expect(diff.getByRole("button", { name: /^Stage the block at line/ })).toHaveCount(2);
		await diff.getByRole("button", { name: /^Stage the block at line 2\d/ }).click();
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
		const hunks = page.getByTestId("git-diff").getByRole("button", { name: /^Stage the block at line/ });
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
		await expect(dock(page).getByRole("button", { name: /^Stage the block at line/ })).toBeInViewport({ ratio: 1 });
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
		await expect(commitButton).toHaveAccessibleDescription("Enter a commit message first");
		await git.getByRole("textbox", { name: "Commit message", exact: true }).fill("docs: change the notes");
		await commitButton.click();

		// Nothing left to commit: the form goes, and the push comes next.
		await expect(git.getByText("No changes: the working tree is clean.", { exact: true })).toBeVisible();
		await expect(git.getByRole("textbox", { name: "Commit message", exact: true })).toHaveCount(0);
		await expect(main).toHaveText(["Push"]);
		await expect(main).toBeFocused();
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

	test("Escape in a field of the dock neither denies a request nor stops the reply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const files = [{ path: "notes.md", staged: "modified", unstaged: null, untracked: false, conflicted: false }];
		const rpc = await openMockedGit(page, {
			"git.status": { repo: { ...REPO, files } },
			"git.diff": { files: [] },
			"chat.abort": {},
			"exec.approval.resolve": {},
		});
		const stop = page.getByRole("button", { name: "Stop the reply", exact: true });
		rpc.emit("chat", { sessionKey: "main", state: "thinking", runId: "run-escape-dock" });
		await expect(stop).toBeVisible();
		const message = dock(page).getByRole("textbox", { name: "Commit message", exact: true });
		await message.press("Escape");
		await message.fill("feat: pages");
		await message.press("Escape");
		await expect(message).toHaveValue("feat: pages");

		// Empty, the field keeps the key as well: a request is denied from the chat only.
		await message.fill("");
		rpc.emit("exec.approval.requested", { requestId: "req-escape-dock", command: "make", sessionKey: "main" });
		await expect(page.locator("#approval-req-escape-dock")).toBeVisible();
		await message.press("Escape");
		await message.press("Escape");
		expect(rpc.params("exec.approval.resolve")).toEqual([]);
		expect(rpc.params("chat.abort")).toEqual([]);

		// From the message box: the request first, then the reply.
		await page.locator("#chatInput").press("Escape");
		await expect.poll(() => rpc.params("exec.approval.resolve")).toMatchObject([{ requestId: "req-escape-dock" }]);
		expect(rpc.params("chat.abort")).toEqual([]);
		rpc.emit("exec.approval.resolved", { requestId: "req-escape-dock", decision: "denied", sessionKey: "main" });
		await expect(page.locator("#approval-req-escape-dock")).toHaveCount(0);
		await page.locator("#chatInput").press("Escape");
		await expect.poll(() => rpc.params("chat.abort")).toEqual([{ sessionKey: "main" }]);
		expect(pageErrors).toEqual([]);
	});

	test("fills the commit message from the agent's draft", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		fs.writeFileSync(path.join(project.directory, "notes.md"), "notes, longer\n");
		git(project.directory, "add", "notes.md");
		await page.reload();
		await openChat(page);
		await openGit(page);
		await mockRpcs(page, { "git.draft": { title: "docs: expand the notes", body: "They were too short." } });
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
		const drafts = await holdRpc(page, "git.draft");
		await page.clock.install();
		await dock(page).getByRole("button", { name: "Draft with the agent", exact: true }).click();
		await page.clock.fastForward(60_000);
		await drafts.answer({ title: "docs: expand the notes", body: "" });
		await expect(dock(page).getByRole("textbox", { name: "Commit message", exact: true })).toHaveValue(
			"docs: expand the notes",
		);
		expect(pageErrors).toEqual([]);
	});

	test("keeps a commit message typed during the draft, and offers the draft", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const files = [{ path: "a.ts", staged: "modified", unstaged: null, untracked: false, conflicted: false }];
		await openMockedGit(page, {
			"git.status": { repo: { ...REPO, files } },
			"git.commit": { sha: "abcdef1234", subject: "fix: my last words" },
		});
		const drafts = await holdRpc(page, "git.draft");
		const form = page.getByTestId("git-view").getByRole("form", { name: "Commit", exact: true });
		const message = form.getByRole("textbox", { name: "Commit message", exact: true });
		const ask = form.getByRole("button", { name: "Draft with the agent", exact: true });
		const offer = form.getByRole("alert");

		await ask.click();
		await message.fill("fix: my own words");
		await drafts.answer({ title: "chore: the draft", body: "" });
		await expect(offer).toContainText("chore: the draft");
		await expect(message).toHaveValue("fix: my own words");
		await offer.getByRole("button", { name: "Keep my text", exact: true }).click();
		await expect(offer).toHaveCount(0);
		await expect(message).toBeFocused();
		await expect(message).toHaveValue("fix: my own words");

		await ask.click();
		await message.fill("fix: other words");
		await drafts.answer({ title: "chore: another draft", body: "" }, 1);
		await offer.getByRole("button", { name: "Use the draft", exact: true }).click();
		await expect(message).toHaveValue("chore: another draft");
		await expect(message).toBeFocused();

		// The offer was about the text that is now committed.
		await ask.click();
		await message.fill("fix: my last words");
		await drafts.answer({ title: "chore: one more draft", body: "" }, 2);
		await expect(offer).toBeVisible();
		await form.getByRole("button", { name: "Commit", exact: true }).click();
		await expect(message).toHaveValue("");
		await expect(offer).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("keeps a pull request typed during the draft, in French", async ({ page }) => {
		await openMockedGit(page, {});
		const drafts = await holdRpc(page, "git.draft");
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		const panel = page.getByTestId("git-view").getByRole("region", { name: "Pull request", exact: true });
		await panel.getByRole("button", { name: "Rédiger avec l’agent", exact: true }).click();
		const title = panel.getByRole("textbox", { name: /^Titre/ });
		await title.fill("feat: mon titre");
		await drafts.answer({ title: "chore: le brouillon", body: "Le texte" });
		await expect(panel.getByRole("alert")).toContainText(
			"Le brouillon de l’agent est prêt\u00a0: «\u00a0chore: le brouillon\u00a0». Votre texte a été gardé.",
		);
		await expect(title).toHaveValue("feat: mon titre");
		await panel.getByRole("button", { name: "Utiliser le brouillon", exact: true }).click();
		await expect(title).toHaveValue("chore: le brouillon");
	});

	test("does not show the diff of the last file while the next one loads", async ({ page }) => {
		const file = (name) => ({
			path: name,
			staged: null,
			unstaged: "modified",
			untracked: false,
			conflicted: false,
		});
		const diffOf = (name) => ({
			kind: "text",
			hunks: [
				{
					header: "@@ -1 +1 @@",
					oldStart: 1,
					newStart: 1,
					lines: [{ kind: "add", oldLine: null, newLine: 1, text: `text of ${name}` }],
				},
			],
		});
		await openMockedGit(page, {
			"git.status": { repo: { ...REPO, files: [file("a.ts"), file("b.ts")] } },
			"git.diff": ({ path: name }) => diffOf(name),
		});
		const diff = page.getByTestId("git-diff");
		await dock(page).getByRole("button", { name: "Modified a.ts", exact: true }).click();
		await expect(diff).toContainText("text of a.ts");
		const reads = await holdRpc(page, "git.diff");
		await dock(page).getByRole("button", { name: "Modified b.ts", exact: true }).click();
		await expect.poll(reads.count).toBe(1);
		await expect(dock(page).getByText("text of a.ts", { exact: true })).toHaveCount(0);
		await reads.answer(diffOf("b.ts"));
		await expect(diff).toContainText("text of b.ts");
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
		await expect(page.getByText("antre/e2e pushed", { exact: true })).toBeVisible();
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
		await expect(panel.getByText(/no GitHub remote named “origin”/)).toBeVisible();

		await mockRpcs(page, {
			"git.pr": {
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
			},
		});
		// Switching views remounts the panel, which reloads the pull request.
		await dock(page).getByRole("radio", { name: "Agent edits", exact: true }).click();
		await dock(page).getByRole("radio", { name: "Git", exact: true }).click();

		await expect(panel.getByRole("link", { name: "#42 feat: e2e", exact: true })).toHaveAttribute(
			"href",
			"https://github.com/o/r/pull/42",
		);
		await expect(panel.getByRole("list", { name: "Checks", exact: true }).getByRole("listitem")).toHaveCount(2);
		const chip = page.getByRole("button", { name: "Git: antre/e2e · #42 Open · Checks failed", exact: true });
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
		const pulls = await holdRpc(page, "git.pr");
		const titled = (title) => {
			const answer = pullRequest(42, "open");
			return { ...answer, pr: { ...answer.pr, title } };
		};
		await openGit(page);
		await expect.poll(pulls.count).toBe(1);
		await dock(page).getByRole("radio", { name: "Agent edits", exact: true }).click();
		await dock(page).getByRole("radio", { name: "Git", exact: true }).click();
		await expect.poll(pulls.count).toBe(2);

		const panel = dock(page).getByRole("region", { name: "Pull request", exact: true });
		await pulls.answer(titled("asked last"), 1);
		await expect(panel.getByRole("link", { name: "#42 asked last", exact: true })).toBeVisible();
		await pulls.answer(titled("asked first"));
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await expect(panel.getByRole("link")).toHaveText("#42 asked last");
		expect(pageErrors).toEqual([]);
	});

	test("reads the pull request of the project the session was given", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let repo = REPO;
		const rpc = await openMockedGit(page, {
			"git.status": () => ({ repo }),
			"git.pr": () => (repo === REPO ? pullRequest(42, "open") : pullRequest(7, "merged")),
		});
		const panel = dock(page).getByRole("region", { name: "Pull request", exact: true });
		await expect(page.getByRole("button", { name: /^Git: antre\/e2e · #42 Open/ })).toBeVisible();
		await expect(panel.getByRole("link", { name: /^#42/ })).toBeVisible();

		// Same branch name and commit: only the folder tells the two projects apart.
		repo = { ...REPO, root: "/work/site" };
		rpc.emit("session", { kind: "patched", sessionKey: "main", version: 9 });
		await expect(page.getByRole("button", { name: /^Git: antre\/e2e · #7 Merged/ })).toBeVisible();
		await expect(panel.getByRole("link", { name: /^#7/ })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("puts the archive forward once the pull request is merged and its branch deleted", async ({ page }) => {
		await openMockedGit(page, {
			"git.status": { repo: { ...REPO, upstream: null } },
			"git.pr": pullRequest(42, "merged"),
		});
		await expect(page.getByTestId("git-view").locator(".an-btn--primary")).toHaveText(["Archive the session"]);
	});

	test("says why the pull request could not be read, and reads it again", async ({ page }) => {
		await openMockedGit(page, { "git.pr": { __error: "GitHub answered 502: Bad gateway" } });
		const panel = dock(page).getByRole("region", { name: "Pull request", exact: true });
		await expect(panel.getByRole("alert")).toContainText("GitHub answered 502: Bad gateway");
		const reads = await holdRpc(page, "git.pr");
		await panel.getByRole("button", { name: "Retry", exact: true }).click();
		await reads.answer(pullRequest(42, "open"), (await reads.count()) - 1);
		await expect(panel.getByRole("link", { name: /^#42/ })).toBeVisible();
		await expect(panel.getByRole("alert")).toHaveCount(0);
	});

	test("follows the pull request: auto-fix switch, review comments and wrap-up", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		origin = initRepository(project.directory, "antre/e2e");
		git(project.directory, "push", "-q", "-u", "origin", "antre/e2e");
		await page.reload();
		await openChat(page);
		await openGit(page);
		// Stand in for GitHub: `git.pr` reflects the switch and the pull request state.
		const link = { number: 42, url: "https://github.com/o/r/pull/42" };
		let state = "open";
		let isWatched = false;
		const watch = () => ({ ...link, autofix: isWatched, status: state, wakes: 0 });
		const comment = { path: null, line: null, changesRequested: false };
		const rpc = await mockRpcs(page, {
			"git.pr": () => ({
				pr: { ...link, title: "feat: e2e", state, base: "main", headSha: "abc", conflicted: state === "open" },
				checks: { state: "success", items: [{ name: "test", state: "success", url: null }] },
				comments: [
					{
						...comment,
						id: 3,
						kind: "inline",
						author: "reviewer",
						body: "Rename this function.",
						path: "src/lib.rs",
						line: 12,
						url: `${link.url}#discussion_r3`,
						createdAt: "2026-12-01T10:00:00Z",
					},
					{
						...comment,
						id: 9,
						kind: "conversation",
						author: "me",
						body: "Renamed in abc1234.\n\n<!-- antre:agent -->",
						url: `${link.url}#issuecomment-9`,
						createdAt: "2026-12-01T10:05:00Z",
					},
				],
				watch: watch(),
				unavailable: null,
			}),
			"git.pr.autofix": ({ enabled }) => {
				isWatched = enabled;
				return watch();
			},
			"sessions.patch": ({ archived }) => (archived ? { ok: true } : FROM_SERVER),
		});
		await dock(page).getByRole("radio", { name: "Agent edits", exact: true }).click();
		await dock(page).getByRole("radio", { name: "Git", exact: true }).click();
		const panel = dock(page).getByRole("region", { name: "Pull request", exact: true });

		await expect(panel.getByRole("alert")).toHaveText(
			"This pull request has conflicts with main. Turn on Auto-fix, or ask the agent to resolve them.",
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
		expect(rpc.params("git.pr.autofix").map(({ enabled }) => enabled)).toEqual([true]);

		state = "merged";
		await dock(page).getByRole("radio", { name: "Agent edits", exact: true }).click();
		await dock(page).getByRole("radio", { name: "Git", exact: true }).click();
		await expect(
			panel.getByText("Pull request #42 was merged. The session's work is done.", { exact: true }),
		).toBeVisible();
		await expect(panel.getByRole("switch", { name: "Auto-fix", exact: true })).toHaveCount(0);
		await panel.getByRole("button", { name: "Archive the session", exact: true }).click();
		await expect(panel.getByRole("status")).toHaveText("Session archived");
		await expect(panel.getByRole("button", { name: "Archive the session", exact: true })).toHaveCount(0);
		expect(rpc.params("sessions.patch").map(({ key }) => key)).toEqual(["main"]);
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
		await page.getByRole("menuitem", { name: "Delete the worktree and its branch", exact: true }).click();
		await page.getByRole("button", { name: "Delete both", exact: true }).click();
		await expect(page.getByText("Worktree and branch deleted", { exact: true })).toBeVisible();
		expect(fs.existsSync(worktree)).toBe(false);
		expect(git(project.directory, "branch", "--list", "antre/main").trim()).toBe("");
		await expect(dock(page).getByText(/This is a shared branch/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
