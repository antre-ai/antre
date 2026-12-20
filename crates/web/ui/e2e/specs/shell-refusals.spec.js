const { expect, test } = require("../base-test");
const { mockRpcs } = require("../mock-rpc");
const { createSession, expectRpcOk, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

function toastSaying(page, text) {
	return page.getByTestId("toast").getByText(text, { exact: true });
}

test.describe("Refusals around the chat", () => {
	test("the list of sessions says what it could not do, then why", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "sessions.pin": { __error: "the disk is full" } });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await createSession(page);
		const key = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
		const name = `Refused ${Date.now()}`;
		await expectRpcOk(page, "sessions.patch", { key, label: name });
		const row = page.locator(`#sessionList .session-item[data-session-key="${key}"]`);
		await expect(row).toContainText(name);

		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
		await expect(toastSaying(page, "Could not update the session list: the disk is full")).toBeVisible();
		await expectRpcOk(page, "sessions.delete", { key, force: true });
		expect(pageErrors).toEqual([]);
	});

	test("an update that fails says why and can be asked for again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let answer = { status: 500, json: { error: "the download was cut" } };
		await page.route("**/api/system/update", (route) => route.fulfill(answer));
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "system-event", {
			event: "update.available",
			payload: { available: true, latest_version: "20991231.01" },
		});
		const update = page.locator("#updateBanner").getByRole("button", { name: "Update now", exact: true });
		await update.focus();
		await page.keyboard.press("Enter");
		await expect(toastSaying(page, "The update failed: the download was cut")).toBeVisible();
		await expect(update).toBeFocused();

		answer = { json: { ok: true, status: "manual_required", command: "brew upgrade antre" } };
		await page.keyboard.press("Enter");
		const dialog = page.getByRole("alertdialog", { name: "Run this command to update Antre", exact: true });
		await expect(dialog).toContainText("brew upgrade antre");
		await dialog.getByRole("button", { name: "Copy the command", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await expect(update).toBeFocused();

		answer = { json: { ok: true, status: "already_up_to_date" } };
		await page.keyboard.press("Enter");
		const upToDate = page.locator("#updateBanner").getByRole("button", { name: "Up to date", exact: true });
		await expect(upToDate).toBeFocused();
		await expect(upToDate).toBeDisabled();
		expect(pageErrors).toEqual([]);
	});
});
