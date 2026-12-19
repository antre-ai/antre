// Shared setup for the side-pane specs: a throwaway project bound to the
// `main` session, and the dock's locators.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { expect } = require("./base-test");
const { expectRpcOk, navigateAndWait, waitForChatSessionReady, waitForWsConnected } = require("./helpers");

const REPO_ROOT = path.resolve(__dirname, "../../../..");
const DATA_DIR = path.join(process.env.ANTRE_E2E_RUNTIME_DIR || path.join(REPO_ROOT, "target/e2e-runtime"), "data");

function dock(page) {
	return page.getByRole("complementary", { name: "Panes beside the session", exact: true });
}

async function openChat(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
	// A fresh runtime has no stored `main` session until something creates it.
	await expectRpcOk(page, "sessions.resolve", { key: "main", include_history: false });
	await page.evaluate(() => {
		for (const key of Object.keys(localStorage)) if (key.startsWith("antre-panes")) localStorage.removeItem(key);
	});
}

/** Show the dock from the toolbar if needed, then open a pane from its "+" menu. */
async function openPaneFromMenu(page, title) {
	if (!(await dock(page).isVisible())) await page.getByRole("button", { name: "Panes", exact: true }).click();
	await dock(page).getByRole("button", { name: "Open a pane", exact: true }).click();
	await page.getByRole("menuitem", { name: new RegExp(`^${title}`) }).click();
	await expect(dock(page).getByRole("tab", { name: title, exact: true })).toHaveAttribute("aria-selected", "true");
}

/** A temporary project directory with `files` ({relative: content}), bound to `main`. */
async function bindProject(page, files) {
	const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "antre-panes-")));
	for (const [relative, content] of Object.entries(files)) {
		const target = path.join(directory, relative);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, content);
	}
	const id = `e2e-panes-${crypto.randomBytes(4).toString("hex")}`;
	const now = Date.now();
	await expectRpcOk(page, "projects.upsert", {
		id,
		label: "E2E panes",
		directory,
		created_at: now,
		updated_at: now,
	});
	await expectRpcOk(page, "sessions.patch", { key: "main", projectId: id });
	return {
		id,
		directory,
		async unbind() {
			await expectRpcOk(page, "sessions.patch", { key: "main", projectId: "" });
			await expectRpcOk(page, "projects.delete", { id });
			fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		},
	};
}

/**
 * Record that the agent changed `file` in session `main` during one turn,
 * the way auto-checkpoints do: a snapshot of `before` and a turn entry.
 */
function recordAgentEdit(file, before) {
	const root = path.join(DATA_DIR, "checkpoints");
	const id = crypto.randomBytes(16).toString("hex");
	const dir = path.join(root, id);
	fs.mkdirSync(path.join(dir, "snapshot"), { recursive: true });
	const existed = before !== null;
	if (existed) fs.writeFileSync(path.join(dir, "snapshot/file"), before);
	const createdAt = Math.floor(Date.now() / 1000);
	fs.writeFileSync(
		path.join(dir, "manifest.json"),
		JSON.stringify({
			id,
			created_at: createdAt,
			reason: "e2e",
			source_path: file,
			source_kind: existed ? "file" : null,
			existed,
			backup_path: existed ? "snapshot/file" : null,
		}),
	);
	fs.appendFileSync(
		path.join(root, "turns.jsonl"),
		`${JSON.stringify({
			run_id: `e2e-${id}`,
			session_key: "main",
			created_at: createdAt,
			checkpoint_ids: [id],
			source_paths: [file],
		})}\n`,
	);
}

module.exports = { DATA_DIR, bindProject, dock, openChat, openPaneFromMenu, recordAgentEdit };
