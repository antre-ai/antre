const fs = require("node:fs");
const path = require("node:path");
const { expect, test } = require("../base-test");
const {
	expectNoPageHorizontalOverflow,
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForWsConnected,
} = require("../helpers");

const repoRoot = path.resolve(__dirname, "../../../../..");
const runtimeRoot = process.env.ANTRE_E2E_RUNTIME_DIR || path.join(repoRoot, "target/e2e-runtime");
const dataDir = path.join(runtimeRoot, "data");
const pendingDir = path.join(dataDir, "learning", "pending");

let seq = 0;

function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Stage a learned change the way the review does: one JSON file per proposal. */
function seedPending({ file, text, reason }) {
	seq += 1;
	const id = `e2e${Date.now()}${seq}`;
	fs.mkdirSync(pendingDir, { recursive: true });
	const proposal = {
		id,
		created_at: new Date().toISOString(),
		origin: { kind: "review", session_key: "main" },
		target: { kind: "memory", file },
		change: { op: "append", text },
		reason,
		base_sha256: null,
	};
	fs.writeFileSync(path.join(pendingDir, `${id}.json`), JSON.stringify(proposal));
	return id;
}

function uniqueNote() {
	seq += 1;
	return `memory/e2e-${Date.now()}-${seq}.md`;
}

function pane(page, name) {
	return page.getByRole("complementary", { name, exact: true });
}

function reviewList(page) {
	return page.getByRole("list", { name: "Changes to review", exact: true });
}

function rowFor(list, name) {
	return list.getByRole("listitem").filter({ hasText: name });
}

test.describe("Learned changes panel", () => {
	test.afterEach(() => {
		fs.rmSync(pendingDir, { recursive: true, force: true });
	});

	test("approving a change applies it and history can roll it back", async ({ page }) => {
		const file = uniqueNote();
		seedPending({ file, text: "- Releases are cut from main.", reason: "environment fact" });
		const pageErrors = await navigateAndWait(page, "/settings/learning");
		await waitForWsConnected(page);

		await expect(page.getByRole("heading", { name: "Learning", exact: true })).toBeVisible();
		const row = rowFor(reviewList(page), file);
		await expect(row).toBeVisible();
		await row.getByRole("button", { name: new RegExp(`^${escapeRegExp(file)}`) }).click();

		const detail = pane(page, file);
		await expect(detail).toBeVisible();
		await expect(detail.getByText("environment fact", { exact: true })).toBeVisible();
		await expect(detail.getByTestId("learning-diff")).toContainText("+- Releases are cut from main.");

		await detail.getByRole("button", { name: "Approve", exact: true }).click();
		await expect(page.getByText("Change applied.", { exact: true })).toBeVisible();
		await expect(row).toHaveCount(0);
		await expect(detail).toHaveCount(0);
		expect(fs.readFileSync(path.join(dataDir, file), "utf8")).toContain("Releases are cut from main.");

		await page.getByRole("tab", { name: "History", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/learning\/history$/);
		const history = page.getByRole("list", { name: "Changes made", exact: true });
		const entry = history.getByRole("listitem").filter({ hasText: file }).first();
		await expect(entry).toBeVisible();
		await expect(entry).toContainText("approved by you");

		await entry.click({ button: "right" });
		const menu = page.getByRole("menu", { name: `Actions for ${file}`, exact: true });
		await expect(menu).toBeVisible();
		await menu.getByRole("menuitem", { name: "Roll back", exact: true }).click();
		const dialog = page.getByRole("alertdialog", { name: `Roll back this change to ${file}?`, exact: true });
		await dialog.getByRole("button", { name: "Roll back", exact: true }).click();

		await expect(page.getByText("Change rolled back.", { exact: true })).toBeVisible();
		await expect(
			history
				.getByRole("listitem")
				.filter({ hasText: file })
				.filter({ has: page.getByText("Rolled back", { exact: true }) }),
		).toHaveCount(1);
		expect(fs.existsSync(path.join(dataDir, file))).toBe(false);
		expect(pageErrors).toEqual([]);
	});

	test("editing a pending change updates its diff and rejecting removes it", async ({ page }) => {
		const file = uniqueNote();
		const id = seedPending({ file, text: "- The CI uses Linux.", reason: "environment fact" });
		const pageErrors = await navigateAndWait(page, "/settings/learning");
		await waitForWsConnected(page);

		const row = rowFor(reviewList(page), file);
		await row.getByRole("button", { name: `Actions for ${file}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Edit", exact: true }).click();

		const detail = pane(page, file);
		const editor = detail.getByRole("textbox", { name: "Text the change adds", exact: true });
		await expect(editor).toHaveValue("- The CI uses Linux.");
		await editor.fill("- The CI uses Linux and macOS runners.");
		await detail.getByRole("button", { name: "Save changes", exact: true }).click();

		await expect(page.getByText("Change updated.", { exact: true })).toBeVisible();
		await expect(detail.getByTestId("learning-diff")).toContainText("+- The CI uses Linux and macOS runners.");
		const staged = JSON.parse(fs.readFileSync(path.join(pendingDir, `${id}.json`), "utf8"));
		expect(staged.change.text).toBe("- The CI uses Linux and macOS runners.");

		await detail.getByRole("button", { name: "Reject", exact: true }).click();
		await detail.getByRole("textbox", { name: /Why\?/ }).fill("too specific");
		await detail.getByRole("button", { name: "Reject change", exact: true }).click();
		await expect(page.getByText("Change rejected.", { exact: true })).toBeVisible();
		await expect(row).toHaveCount(0);
		expect(fs.existsSync(path.join(pendingDir, `${id}.json`))).toBe(false);
		expect(pageErrors).toEqual([]);
	});

	test("what is typed in a change stays when its text arrives late", async ({ page }) => {
		const file = uniqueNote();
		const id = seedPending({ file, text: "- The CI uses Linux.", reason: "environment fact" });
		const pageErrors = await navigateAndWait(page, "/settings/learning");
		await waitForWsConnected(page);

		const detail = pane(page, file);
		const editor = detail.getByRole("textbox", { name: "Text the change adds", exact: true });
		await rowFor(reviewList(page), file)
			.getByRole("button", { name: `Actions for ${file}`, exact: true })
			.click();
		// Types as soon as the editor is drawn, before the page has run its first effects.
		await page.getByRole("menuitem", { name: "Edit", exact: true }).evaluate((item) => {
			const typed = new Promise((resolve) => {
				const watcher = new MutationObserver(() => {
					const field = document.querySelector("aside textarea");
					if (!field) return;
					watcher.disconnect();
					field.value = "- Typed at once.";
					field.dispatchEvent(new Event("input", { bubbles: true }));
					setTimeout(() => requestAnimationFrame(() => setTimeout(resolve)), 100);
				});
				watcher.observe(document.body, { childList: true, subtree: true });
			});
			item.click();
			return typed;
		});
		await expect(editor).toHaveValue("- Typed at once.");

		// Another window changes the same proposal while the editor is open. The second row says that the list is new.
		const other = uniqueNote();
		seedPending({ file: other, text: "- Another fact.", reason: "other" });
		await expectRpcOk(page, "learning.pending.update", { id, text: "- The CI uses Linux only." });
		await expect(rowFor(reviewList(page), other)).toBeVisible();
		await expect(editor).toHaveValue("- Typed at once.");

		await detail.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(detail.getByTestId("learning-diff")).toContainText("+- The CI uses Linux only.");
		await detail.getByRole("button", { name: "Edit", exact: true }).click();
		await expect(editor).toHaveValue("- The CI uses Linux only.");
		expect(pageErrors).toEqual([]);
	});

	test("a change that leaves the list gives the focus to it, and never takes it from an open editor", async ({
		page,
	}) => {
		const [edited, approved] = [uniqueNote(), uniqueNote()];
		seedPending({ file: edited, text: "- One.", reason: "one" });
		seedPending({ file: approved, text: "- Two.", reason: "two" });
		const pageErrors = await navigateAndWait(page, "/settings/learning");
		await waitForWsConnected(page);
		const choose = async (file, name) => {
			await rowFor(reviewList(page), file)
				.getByRole("button", { name: `Actions for ${file}`, exact: true })
				.click();
			await page.getByRole("menuitem", { name, exact: true }).click();
		};

		await choose(approved, "Approve");
		await expect(rowFor(reviewList(page), approved)).toHaveCount(0);
		await expect(page.locator(":focus").getByRole("listitem").filter({ hasText: edited })).toBeVisible();

		await choose(edited, "Edit");
		const editor = pane(page, edited).getByRole("textbox", { name: "Text the change adds", exact: true });
		await expect(editor).toBeFocused();
		const other = uniqueNote();
		const id = seedPending({ file: other, text: "- Three.", reason: "three" });
		await expectRpcOk(page, "learning.pending.update", { id, text: "- Three, revised." });
		await expect(rowFor(reviewList(page), other)).toBeVisible();
		await expectRpcOk(page, "learning.pending.reject", { id });
		await expect(rowFor(reviewList(page), other)).toHaveCount(0);
		await expect(editor).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("an edit the guard refuses keeps the change as proposed", async ({ page }) => {
		const file = uniqueNote();
		seedPending({ file, text: "- Deploys run on Fridays.", reason: "habit" });
		const pageErrors = await navigateAndWait(page, "/settings/learning");
		await waitForWsConnected(page);

		await rowFor(reviewList(page), file)
			.getByRole("button", { name: new RegExp(`^${escapeRegExp(file)}`) })
			.click();
		const detail = pane(page, file);
		await detail.getByRole("button", { name: "Edit", exact: true }).click();
		await detail
			.getByRole("textbox", { name: "Text the change adds", exact: true })
			.fill("-----BEGIN RSA PRIVATE KEY----- abc");
		await detail.getByRole("button", { name: "Save changes", exact: true }).click();
		await expect(detail.getByText(/private key/)).toBeVisible();
		await detail.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(detail.getByTestId("learning-diff")).toContainText("+- Deploys run on Fridays.");
		expect(pageErrors).toEqual([]);
	});

	test("new changes raise a quiet notification that opens the review", async ({ page }) => {
		const first = seedPending({ file: uniqueNote(), text: "- First fact.", reason: "one" });
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);

		const account = page.getByRole("button", { name: /1 learned change awaits your review/ });
		await expect(account).toBeVisible();

		seedPending({ file: uniqueNote(), text: "- Second fact.", reason: "two" });
		// Any learning write broadcasts the `learning` event that refreshes the count.
		await expectRpcOk(page, "learning.pending.update", { id: first, text: "- First fact, revised." });

		const toast = page.getByTestId("toast").filter({ hasText: "2 learned changes await your review" });
		await expect(toast).toBeVisible();
		await toast.getByRole("button", { name: "Review", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/learning$/);
		await expect(reviewList(page).getByRole("listitem")).toHaveCount(2);
		await expect(page.getByRole("button", { name: "Learning Changes await review", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("skills can be pinned and locked", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/settings/learning");
		await waitForWsConnected(page);
		await expectRpcOk(page, "learning.skill.set", { name: "e2e-release", pinned: true });

		await page.getByRole("tab", { name: "Skills", exact: true }).click();
		const pin = page.getByRole("button", { name: "Pin e2e-release", exact: true });
		const lock = page.getByRole("button", { name: "Lock e2e-release", exact: true });
		await expect(pin).toHaveAttribute("aria-pressed", "true");
		await expect(lock).toHaveAttribute("aria-pressed", "false");

		await lock.click();
		await expect(lock).toHaveAttribute("aria-pressed", "true");
		await pin.click();
		await expect(pin).toHaveAttribute("aria-pressed", "false");

		const status = await sendRpcFromPage(page, "learning.status", {});
		expect(status.payload.locked_skills).toContain("e2e-release");
		expect(status.payload.pinned_skills).not.toContain("e2e-release");
		await expectRpcOk(page, "learning.skill.set", { name: "e2e-release", locked: false });
		expect(pageErrors).toEqual([]);
	});

	test("settings save to the config and say a restart is needed", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/settings/learning/settings");
		await waitForWsConnected(page);

		const enabled = page.getByRole("checkbox", { name: "Learn from conversations", exact: true });
		await expect(enabled).not.toBeChecked();
		await enabled.check();
		await page.getByRole("spinbutton", { name: "Most changes per review", exact: true }).fill("5");
		await page.getByRole("button", { name: "Save", exact: true }).click();

		await expect(
			page.getByText("Saved. Restart Antre for these settings to take effect.", { exact: true }),
		).toBeVisible();
		const saved = await sendRpcFromPage(page, "learning.config.get", {});
		expect(saved.payload.config.enabled).toBe(true);
		expect(saved.payload.config.review.max_changes).toBe(5);
		expect(saved.payload.restartRequired).toBe(true);

		await expectRpcOk(page, "learning.config.update", { config: { enabled: false, review: { max_changes: 3 } } });
		expect(pageErrors).toEqual([]);
	});

	test("on a phone the detail opens full screen and closes", async ({ page }, testInfo) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const file = uniqueNote();
		seedPending({ file, text: "- Phone fact.", reason: "phone" });
		const pageErrors = await navigateAndWait(page, "/settings/learning");
		await waitForWsConnected(page);

		await expectNoPageHorizontalOverflow(page, "learning review on a phone", testInfo);
		await rowFor(reviewList(page), file)
			.getByRole("button", { name: new RegExp(`^${escapeRegExp(file)}`) })
			.click();
		const detail = pane(page, file);
		await expect(detail).toBeVisible();
		const box = await detail.boundingBox();
		expect(box?.width).toBe(390);
		await expect(detail.getByRole("button", { name: "Approve", exact: true })).toBeInViewport();
		await detail.getByRole("button", { name: "Close", exact: true }).click();
		await expect(detail).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
