const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

const QR_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path d="M0 0h2v2H0zM3 0h1v1H3zM2 2h1v1H2zM0 3h1v1H0zM3 3h1v1H3z"/></svg>';

async function installWhatsAppMock(page) {
	await page.evaluate(async () => {
		const { href } = new URL(document.querySelector('script[type="module"][src*="js/app.js"]').src);
		const state = await import(`${href.slice(0, href.indexOf("js/app.js"))}js/state.js`);
		window.__whatsappCalls = [];
		state.setConnected(true);
		state.setWs({
			readyState: WebSocket.OPEN,
			send(raw) {
				const { id, method, params } = JSON.parse(raw);
				const resolver = state.pending[id];
				if (!resolver) return;
				if (method === "channels.status") window.__whatsappStatusAsked++;
				else window.__whatsappCalls.push({ method, params });
				const channels = window.__whatsappStatus || [];
				resolver({ ok: true, payload: method === "channels.status" ? { channels } : {} });
				delete state.pending[id];
			},
		});
	});
}

/** What the page sent with this method, oldest first. */
function sentWith(page, method) {
	return page.evaluate(
		(name) => window.__whatsappCalls.filter((call) => call.method === name).map((call) => call.params),
		method,
	);
}

async function sendChannelEvent(page, payload) {
	await page.evaluate(async (event) => {
		const { href } = new URL(document.querySelector('script[type="module"][src*="js/app.js"]').src);
		const events = await import(`${href.slice(0, href.indexOf("js/app.js"))}js/events.js`);
		for (const handler of events.eventListeners.channel || []) handler(event);
	}, payload);
}

test.describe("WhatsApp channel settings", () => {
	test("pairing shows the QR code, then says why it failed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);
		await installWhatsAppMock(page);

		await page.getByRole("button", { name: "Connect WhatsApp", exact: true }).click();
		const modal = page.getByRole("dialog", { name: "Connect WhatsApp" });
		await modal.locator('[data-field="accountId"]').fill("family");
		await expect(modal.locator('select[data-field="dmPolicy"]')).toHaveValue("open");
		await modal.locator('select[data-field="dmPolicy"]').selectOption("allowlist");
		const allowlist = modal.getByRole("textbox", { name: "Allowlist for direct messages", exact: true });
		await allowlist.fill("@15550100");
		await allowlist.press("Enter");
		await expect(modal.getByRole("button", { name: "Remove 15550100", exact: true })).toBeVisible();
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();

		await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		expect(await sentWith(page, "channels.add")).toMatchObject([
			{ account_id: "family", config: { dm_policy: "allowlist", allowlist: ["15550100"] } },
		]);

		await sendChannelEvent(page, {
			kind: "pairing_qr_code",
			account_id: "family",
			qr_data: "2@example",
			qr_svg: QR_SVG,
		});
		const qrCode = modal.getByRole("img", { name: "QR code to pair WhatsApp", exact: true });
		await expect(qrCode).toBeVisible();
		await expect.poll(() => qrCode.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);

		await sendChannelEvent(page, { kind: "pairing_failed", account_id: "family", reason: "The code expired" });
		const failure = modal.getByRole("alert");
		await expect(failure).toContainText("The pairing failed");
		await expect(failure).toContainText("The code expired");
		await expect(qrCode).toHaveCount(0);
		await expect(modal.getByText(/^The QR code is renewed automatically\./)).toHaveCount(0);

		// The server keeps the refused code in the state of the account: it must not come back on screen.
		const setCode = (code) =>
			page.evaluate(
				([qr_data, qr_svg]) => {
					window.__whatsappStatusAsked = 0;
					const extra = { qr_data, qr_svg };
					window.__whatsappStatus = [{ type: "whatsapp", account_id: "family", status: "disconnected", extra }];
				},
				[code, QR_SVG],
			);
		await setCode("2@example");
		await expect.poll(() => page.evaluate(() => window.__whatsappStatusAsked)).toBeGreaterThan(1);
		await expect(failure).toBeVisible();
		await expect(qrCode).toHaveCount(0);

		// WhatsApp can send another one after a refusal: it takes the place of the error.
		await setCode("2@second");
		await expect(qrCode).toBeVisible();
		await expect(failure).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("after a failure one starts again under another account ID, with the rest of the form kept", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);
		await installWhatsAppMock(page);

		await page.getByRole("button", { name: "Connect WhatsApp", exact: true }).click();
		const modal = page.getByRole("dialog", { name: "Connect WhatsApp" });
		const accountId = modal.locator('[data-field="accountId"]');
		await modal.locator('select[data-field="dmPolicy"]').selectOption("allowlist");
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();
		await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		await sendChannelEvent(page, { kind: "pairing_failed", account_id: "main", reason: "refused" });
		await modal.getByRole("button", { name: "Start again", exact: true }).click();

		// The server keeps the files of "main" locked until it restarts.
		await expect(accountId).toHaveValue("main-2");
		await expect(accountId).toBeFocused();
		await expect(modal.locator('select[data-field="dmPolicy"]')).toHaveValue("allowlist");
		expect(await sentWith(page, "channels.remove")).toEqual([{ type: "whatsapp", account_id: "main" }]);
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();
		await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		expect((await sentWith(page, "channels.add")).at(-1)).toMatchObject({
			account_id: "main-2",
			config: { dm_policy: "allowlist" },
		});
		expect(pageErrors).toEqual([]);
	});

	test("once paired the dialog closes, says so once, and opens again on an empty form", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);
		await installWhatsAppMock(page);

		const connect = page.getByRole("button", { name: "Connect WhatsApp", exact: true });
		await connect.click();
		const modal = page.getByRole("dialog", { name: "Connect WhatsApp" });
		await modal.locator('[data-field="accountId"]').fill("family");
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();
		await expect(modal.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();

		// The dialog also asks for the state by itself: that answer comes after the event of the server.
		await page.evaluate(() => {
			window.__whatsappStatus = [{ type: "whatsapp", account_id: "family", status: "connected" }];
		});
		await sendChannelEvent(page, { kind: "pairing_complete", account_id: "family" });
		await sendChannelEvent(page, { kind: "pairing_complete", account_id: "family" });
		await expect(modal).toBeHidden();
		await expect(page.getByText("WhatsApp is connected", { exact: true })).toHaveCount(1);
		await connect.click();
		await expect(modal.locator('[data-field="accountId"]')).toHaveValue("");
		await expect(modal.getByRole("button", { name: "Start pairing", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
