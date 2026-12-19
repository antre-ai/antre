const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

const QR_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path d="M0 0h2v2H0zM3 0h1v1H3zM2 2h1v1H2zM0 3h1v1H0zM3 3h1v1H3z"/></svg>';

async function installWhatsAppMock(page) {
	await page.evaluate(async () => {
		const { href } = new URL(document.querySelector('script[type="module"][src*="js/app.js"]').src);
		const state = await import(`${href.slice(0, href.indexOf("js/app.js"))}js/state.js`);
		window.__whatsappAddRequest = null;
		state.setConnected(true);
		state.setWs({
			readyState: WebSocket.OPEN,
			send(raw) {
				const { id, method, params } = JSON.parse(raw);
				const resolver = state.pending[id];
				if (!resolver) return;
				if (method === "channels.add") window.__whatsappAddRequest = params;
				resolver({ ok: true, payload: method === "channels.status" ? { channels: [] } : {} });
				delete state.pending[id];
			},
		});
	});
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
		const allowlist = modal.getByRole("textbox", { name: "DM allowlist", exact: true });
		await allowlist.fill("@15550100");
		await allowlist.press("Enter");
		await expect(modal.getByRole("button", { name: "Remove 15550100", exact: true })).toBeVisible();
		await modal.getByRole("button", { name: "Start pairing", exact: true }).click();

		await expect(modal.getByText("Waiting for QR code…", { exact: true })).toBeVisible();
		expect(await page.evaluate(() => window.__whatsappAddRequest)).toMatchObject({
			account_id: "family",
			config: { dm_policy: "allowlist", allowlist: ["15550100"] },
		});

		await sendChannelEvent(page, {
			kind: "pairing_qr_code",
			account_id: "family",
			qr_data: "2@example",
			qr_svg: QR_SVG,
		});
		const qrCode = modal.getByRole("img", { name: "WhatsApp pairing QR code", exact: true });
		await expect(qrCode).toBeVisible();
		await expect.poll(() => qrCode.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);

		await sendChannelEvent(page, { kind: "pairing_failed", account_id: "family", reason: "The code expired" });
		await expect(modal.getByRole("alert")).toHaveText("The code expired");
		expect(pageErrors).toEqual([]);
	});
});
