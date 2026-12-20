const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { openChannels } = require("../channel-mocks");
const { lateAnswer, mockRpcs } = require("../mock-rpc");

const QR_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path d="M0 0h2v2H0zM3 0h1v1H3zM2 2h1v1H2zM0 3h1v1H0zM3 3h1v1H3z"/></svg>';

test.describe("WhatsApp channel settings", () => {
	test("pairing shows the QR code, then says why it failed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChannels(page);

		await page.getByRole("button", { name: "Connect WhatsApp", exact: true }).click();
		const modal = page.getByRole("dialog", { name: "Connect WhatsApp" });
		await modal.locator('[data-field="accountId"]').fill("family");
		await expect(modal.locator('select[data-field="dmPolicy"]')).toHaveValue("allowlist");
		const allowlist = modal.getByRole("textbox", { name: "Allowlist for direct messages", exact: true });
		await allowlist.fill("@15550100");
		await allowlist.press("Enter");
		await expect(modal.getByRole("button", { name: "Remove 15550100", exact: true })).toBeVisible();
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();

		await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		expect(rpc.params("channels.add")).toMatchObject([
			{ account_id: "family", config: { dm_policy: "allowlist", allowlist: ["15550100"] } },
		]);

		rpc.emit("channel", {
			kind: "pairing_qr_code",
			account_id: "family",
			qr_data: "2@example",
			qr_svg: QR_SVG,
		});
		const qrCode = modal.getByRole("img", { name: "QR code to pair WhatsApp", exact: true });
		await expect(qrCode).toBeVisible();
		await expect.poll(() => qrCode.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);

		rpc.emit("channel", { kind: "pairing_failed", account_id: "family", reason: "The code expired" });
		const failure = modal.getByRole("alert");
		await expect(failure).toContainText("The pairing failed");
		await expect(failure).toContainText("The code expired");
		await expect(qrCode).toHaveCount(0);
		await expect(modal.getByText(/^The QR code is renewed automatically\./)).toHaveCount(0);

		// The server keeps the refused code in the state of the account: it must not come back on screen.
		const setCode = (code) => {
			const extra = { qr_data: code, qr_svg: QR_SVG };
			const family = { type: "whatsapp", account_id: "family", status: "disconnected", extra };
			return mockRpcs(page, { "channels.status": { channels: [family] } });
		};
		const asked = await setCode("2@example");
		await expect.poll(() => asked.params("channels.status").length).toBeGreaterThan(1);
		await expect(failure).toBeVisible();
		await expect(qrCode).toHaveCount(0);

		// WhatsApp can send another one after a refusal: it takes the place of the error.
		await setCode("2@second");
		await expect(qrCode).toBeVisible();
		await expect(failure).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("after a failure one starts again with the form as it was", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChannels(page);

		await page.getByRole("button", { name: "Connect WhatsApp", exact: true }).click();
		const modal = page.getByRole("dialog", { name: "Connect WhatsApp" });
		const accountId = modal.locator('[data-field="accountId"]');
		await accountId.fill("family");
		await modal.locator('select[data-field="dmPolicy"]').selectOption("allowlist");
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();
		await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		rpc.emit("channel", { kind: "pairing_failed", account_id: "family", reason: "refused" });

		// The account that failed stays until the server has let it go: it cannot be asked for twice.
		const startAgain = modal.getByRole("button", { name: "Start again", exact: true });
		await mockRpcs(page, { "channels.remove": { __error: "the store is busy" } });
		await startAgain.click();
		await expect(page.getByText("Could not delete “family”: the store is busy", { exact: true })).toBeVisible();
		await expect(startAgain).toBeVisible();
		const removal = lateAnswer();
		await mockRpcs(page, { "channels.remove": () => removal.answer });
		await startAgain.click();
		await expect(startAgain).toHaveAttribute("aria-busy", "true");
		removal.give({ removed: "family", type: "whatsapp" });

		await expect(accountId).toHaveValue("family");
		await expect(accountId).toBeFocused();
		await expect(modal.locator('select[data-field="dmPolicy"]')).toHaveValue("allowlist");
		const asked = { type: "whatsapp", account_id: "family" };
		expect(rpc.params("channels.remove")).toEqual([asked, asked]);
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();
		await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		expect(rpc.params("channels.add").at(-1)).toMatchObject({
			account_id: "family",
			config: { dm_policy: "allowlist" },
		});
		expect(pageErrors).toEqual([]);
	});

	test("a removal that ends after the dialog was closed leaves the next pairing alone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChannels(page);
		const connect = page.getByRole("button", { name: "Connect WhatsApp", exact: true });
		const modal = page.getByRole("dialog", { name: "Connect WhatsApp" });
		const startPairing = async () => {
			await connect.click();
			await modal.getByRole("button", { name: "Start pairing", exact: true }).click();
			await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		};
		await startPairing();
		rpc.emit("channel", { kind: "pairing_failed", account_id: "main", reason: "refused" });
		const removal = lateAnswer();
		await mockRpcs(page, { "channels.remove": () => removal.answer });
		await modal.getByRole("button", { name: "Start again", exact: true }).click();
		await expect.poll(() => rpc.params("channels.remove").length).toBe(1);
		await modal.getByRole("button", { name: "Close", exact: true }).click();
		await expect(modal).toBeHidden();

		await startPairing();
		const asked = rpc.count("channels.status");
		removal.give({ removed: "main", type: "whatsapp" });
		await expect.poll(() => rpc.count("channels.status")).toBeGreaterThan(asked);
		rpc.emit("channel", { kind: "pairing_qr_code", account_id: "main", qr_data: "2@example", qr_svg: QR_SVG });
		await expect(modal.getByRole("img", { name: "QR code to pair WhatsApp", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("once paired the dialog closes, says so once, and opens again on an empty form", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChannels(page);

		const connect = page.getByRole("button", { name: "Connect WhatsApp", exact: true });
		await connect.click();
		const modal = page.getByRole("dialog", { name: "Connect WhatsApp" });
		await modal.locator('[data-field="accountId"]').fill("family");
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();
		await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();

		// The dialog also asks for the state by itself: that answer comes after the event of the server.
		const family = { type: "whatsapp", account_id: "family", status: "connected" };
		await mockRpcs(page, { "channels.status": { channels: [family] } });
		rpc.emit("channel", { kind: "pairing_complete", account_id: "family" });
		rpc.emit("channel", { kind: "pairing_complete", account_id: "family" });
		await expect(modal).toBeHidden();
		await expect(page.getByText("WhatsApp is connected", { exact: true })).toHaveCount(1);
		await page.getByRole("button", { name: "Connect a channel", exact: true }).click();
		await connect.click();
		await expect(modal.locator('[data-field="accountId"]')).toHaveValue("");
		await expect(modal.getByRole("button", { name: "Start pairing", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
