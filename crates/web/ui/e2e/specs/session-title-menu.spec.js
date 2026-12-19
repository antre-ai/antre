const { expect, test } = require("../base-test");
const { mockRpcs } = require("../account-mocks");
const {
	createSession,
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const LONG_NAME = "Préparer la réunion du comité de pilotage de janvier";

/** Opens a new session called `LONG_NAME`, and gives its key. */
async function openNamedSession(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await page.locator("#newSessionBtn").click();
	await expect(page).toHaveURL(/\/chats\/session\//);
	const key = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
	await expectRpcOk(page, "sessions.patch", { key, label: LONG_NAME });
	await expect(page.locator("#sessionNameMount")).toContainText(LONG_NAME);
	return key;
}

function setMessageCount(page, sessionKey) {
	return page.evaluate((key) => {
		const session = window.__antre_stores.sessionStore.getByKey(key);
		session.messageCount = 12;
		session.dataVersion.value++;
	}, sessionKey);
}

test.describe("Title of the session", () => {
	test("holds the whole name, and its menu ends with the deletion", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const key = await openNamedSession(page);
		const title = page.getByRole("button", { name: `Session actions: ${LONG_NAME}`, exact: true });
		await expect(title).toHaveText(LONG_NAME);
		await title.click();
		await expect(page.getByRole("menuitem").last()).toHaveText("Delete the session");
		await page.keyboard.press("Escape");
		await sendRpcFromPage(page, "sessions.delete", { key, force: true });
		expect(pageErrors).toEqual([]);
	});

	test("the question before a deletion says what is lost, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const key = await openNamedSession(page);
		const child = `session:below-${Date.now()}`;
		await expectRpcOk(page, "sessions.resolve", { key: child });
		await expectRpcOk(page, "sessions.patch", { key: child, parentSessionKey: key });
		await expect
			.poll(() => page.evaluate((k) => window.__antre_stores.sessionStore.getByKey(k)?.parentSessionKey, child))
			.toBe(key);
		await setMessageCount(page, key);

		await page.getByRole("button", { name: /^Actions de la session/ }).click();
		await page.getByRole("menuitem", { name: "Supprimer la session", exact: true }).click();
		const question = page.getByRole("alertdialog", {
			name: `Supprimer la session «\u00a0${LONG_NAME}\u00a0»\u00a0?`,
			exact: true,
		});
		await expect(question).toContainText("12 messages");
		await expect(question).toContainText("sous-session");
		await question.getByRole("button", { name: "Supprimer la session", exact: true }).click();
		await expect(page.locator(`.session-item[data-session-key="${key}"]`)).toHaveCount(0);
		await sendRpcFromPage(page, "sessions.delete", { key: child, force: true });
		expect(pageErrors).toEqual([]);
	});

	test("a name that the server refuses stays in the field, with the reason", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const patches = { __error: "Refused by the test" };
		const { params } = await mockRpcs(page, { "sessions.patch": patches });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await createSession(page);
		const key = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);

		await page.getByRole("button", { name: /^Session actions: / }).click();
		await page.getByRole("menuitem", { name: "Rename the session", exact: true }).click();
		const field = page.locator("#sessionNameMount").getByRole("textbox", { name: "Session name", exact: true });
		await field.fill("Budget of January");
		await field.press("Enter");
		await expect(page.getByTestId("toast").filter({ hasText: "Refused by the test" })).toBeVisible();
		await expect(field).toHaveValue("Budget of January");
		expect(params("sessions.patch")).toEqual([{ key, label: "Budget of January" }]);

		await field.press("Escape");
		await expect(field).toHaveCount(0);
		await sendRpcFromPage(page, "sessions.delete", { key, force: true });
		expect(pageErrors).toEqual([]);
	});

	test("clearing the messages asks first and says how many are lost, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const { params } = await mockRpcs(page, { "chat.clear": {} });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await setMessageCount(page, "main");

		const openQuestion = async () => {
			await page.getByRole("button", { name: /^Actions de la session/ }).click();
			await page.getByRole("menuitem", { name: "Effacer la conversation", exact: true }).click();
			return page.getByRole("alertdialog", { name: /^Effacer la conversation de «/ });
		};
		const question = await openQuestion();
		await expect(question).toContainText("12 messages");
		await question.getByRole("button", { name: "Annuler", exact: true }).click();
		await expect(question).toHaveCount(0);
		expect(params("chat.clear")).toEqual([]);

		await (await openQuestion()).getByRole("button", { name: "Effacer la conversation", exact: true }).click();
		await expect.poll(() => params("chat.clear")).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("a deletion that would lose uncommitted changes asks again before it is forced", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const refusal = { __error: "worktree has uncommitted changes; use force: true to delete anyway" };
		const { params } = await mockRpcs(page, {
			"sessions.delete": ({ force }) => (force ? {} : refusal),
		});
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await createSession(page);
		const key = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
		const question = page.getByRole("alertdialog", { name: /and its uncommitted changes\?$/ });

		await page.getByRole("button", { name: /^Session actions: / }).click();
		await page.getByRole("menuitem", { name: "Delete the session", exact: true }).click();
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(params("sessions.delete")).toEqual([{ key }]);

		// From its row, where the server is asked once the time to undo is over.
		const row = page.locator(`#sessionList .session-item[data-session-key="${key}"]`);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		const toast = (text) => page.getByTestId("toast").filter({ hasText: text });
		await toast("Deleted")
			.getByRole("button", { name: /^Dismiss/ })
			.click();
		await toast("was not deleted").getByRole("button", { name: "Delete the session", exact: true }).click();
		await question.getByRole("button", { name: "Delete the session", exact: true }).click();
		await expect.poll(() => params("sessions.delete")).toEqual([{ key }, { key }, { key, force: true }]);
		expect(pageErrors).toEqual([]);
	});

	test("is renamed over the whole bar of a phone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const key = await openNamedSession(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.getByRole("button", { name: /^Session actions: / }).click();
		await page.getByRole("menuitem", { name: "Rename the session", exact: true }).click();
		const field = page.locator("#sessionNameMount").getByRole("textbox", { name: "Session name", exact: true });
		await expect(field).toBeFocused();
		await expect(page.locator("#sessionNameMount").getByRole("button")).toHaveCount(0);
		await field.press("Escape");
		await sendRpcFromPage(page, "sessions.delete", { key, force: true });
		expect(pageErrors).toEqual([]);
	});

	test("a session that only had its sandbox switched is still welcomed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await createSession(page);
		const key = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
		await expectRpcOk(page, "sessions.patch", { key, sandboxEnabled: true });
		await expectRpcOk(page, "sessions.patch", { key, sandboxEnabled: false });
		const answer = await sendRpcFromPage(page, "chat.history", { sessionKey: key });
		expect(JSON.stringify(answer.payload)).toContain('"role":"system"');

		await page.reload();
		await expect(page.locator("#welcomeCard, #noProvidersCard")).toBeVisible();
		await sendRpcFromPage(page, "sessions.delete", { key, force: true });
		expect(pageErrors).toEqual([]);
	});
});
