// What another session's agent sent, read from a stored transcript through the
// gateway's own history endpoint: no route is mocked here.

const fs = require("node:fs");
const { dirname, join } = require("node:path");
const { expect, test } = require("../base-test");
const { createSession, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { DATA_DIR } = require("../side-panes-helpers");

const ENTRIES = [
	{ role: "user", content: "Check the disk of the homelab" },
	{ role: "assistant", content: "On it.", model: "m", provider: "p" },
	{ role: "user", content: "The disk is **91%** full.", origin: { kind: "session", sessionKey: "main" } },
	{ role: "user", content: "From a gone session", origin: { kind: "session", sessionKey: "agent:gone" } },
	{ role: "assistant", content: "Disk checked: 91% used.", model: "m", provider: "p" },
	{ role: "user", content: "Continue" },
];

async function openStoredSession(page, entries) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await createSession(page);
	const key = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
	const file = join(DATA_DIR, "sessions/v1", `k${Buffer.from(key).toString("hex")}`, "history.jsonl");
	fs.mkdirSync(dirname(file), { recursive: true });
	fs.writeFileSync(file, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
	await page.reload();
	await waitForWsConnected(page);
}

test("messages from another session are folded rows, not user bubbles", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await openStoredSession(page, ENTRIES);
	const messages = page.locator("#messages");

	await expect(messages.locator(".msg.user")).toHaveText(["Check the disk of the homelab", "Continue"]);
	await expect(messages.getByText("Disk checked: 91% used.", { exact: true })).toBeVisible();
	await expect(messages.locator(".msg.assistant")).toHaveCount(2);

	const rows = messages.getByTestId("session-message");
	await expect(rows).toHaveCount(2);
	await expect(rows.locator("summary")).toHaveText([/^Message from /, "Message from agent:gone"]);
	for (const row of await rows.all()) await expect(row).not.toHaveAttribute("open", "");

	const gone = rows.nth(1);
	await gone.locator("summary").click();
	await expect(gone.getByText("From a gone session", { exact: true })).toBeVisible();
	await expect(gone.getByRole("link")).toHaveCount(0);

	const fromMain = rows.nth(0);
	await fromMain.locator("summary").click();
	await expect(fromMain).toHaveAttribute("open", "");
	await expect(fromMain.locator("strong").getByText("91%", { exact: true })).toBeVisible();
	const link = fromMain.getByRole("link", { name: "main", exact: true });
	await expect(link).toHaveAttribute("href", "/chats/main");
	await link.click();
	await expect(page).toHaveURL(/\/chats\/main$/);

	expect(pageErrors).toEqual([]);
});
