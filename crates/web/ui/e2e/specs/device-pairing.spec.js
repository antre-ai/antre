const { expect, test } = require("../base-test");
const { expectPageContentMounted, rowButton, watchPageErrors } = require("../helpers");

// Runs against its own daemon (project "device-pairing"): every request
// counts as remote and the setup code is fixed, so a real password is set
// once and new browser contexts really are signed out.

const PASSWORD = "pairing-e2e-password";

test.describe.configure({ mode: "serial" });

/** Signed in once per file: repeated password logins from one address
 * would trip the login rate limit. */
let ownerState = null;

/** Device names unique per test run, so repeated runs on one daemon do not collide. */
let runCounter = 0;
function uniqueName(base) {
	runCounter += 1;
	return `${base} ${Date.now().toString(36)}${runCounter}`;
}

/** A browser context signed in with the password. */
async function signedInContext(browser, baseURL) {
	if (!ownerState) {
		const context = await browser.newContext({ baseURL });
		const status = await (await context.request.get("/api/auth/status")).json();
		const response = status.setup_complete
			? await context.request.post("/api/auth/login", { data: { password: PASSWORD } })
			: await context.request.post("/api/auth/setup", { data: { password: PASSWORD, setup_code: "123456" } });
		expect(response.ok()).toBeTruthy();
		ownerState = await context.storageState();
		await context.close();
	}
	return browser.newContext({ baseURL, storageState: ownerState });
}

async function signedInPage(browser, baseURL) {
	const context = await signedInContext(browser, baseURL);
	const page = await context.newPage();
	const errors = watchPageErrors(page);
	await page.goto("/settings/devices");
	await expectPageContentMounted(page);
	await expect(page.getByRole("heading", { name: "Devices", exact: true })).toBeVisible();
	return { context, page, errors };
}

async function newDevicePage(browser, baseURL, query = "?pair") {
	const context = await browser.newContext({ baseURL });
	const page = await context.newPage();
	const errors = watchPageErrors(page);
	await page.goto(`/login${query}`);
	await expect(page.getByRole("heading", { name: "Connect this device", exact: true })).toBeVisible();
	return { context, page, errors };
}

async function expectSignedIn(page) {
	await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).not.toBe("/login");
	const status = await page.request.get("/api/auth/status");
	expect((await status.json()).authenticated).toBeTruthy();
}

test.describe("Device pairing", () => {
	test("a new device signs in with the code a signed-in device shows", async ({ browser, baseURL }) => {
		const owner = await signedInPage(browser, baseURL);
		await owner.page.getByRole("button", { name: "Connect a device", exact: true }).click();
		const code = (await owner.page.getByTestId("pairing-code").textContent()).trim();
		expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
		await expect(owner.page.getByRole("img", { name: "QR code to connect a new device" })).toBeVisible();
		await expect(owner.page.getByTestId("pairing-code")).toBeFocused();

		const laptop = uniqueName("E2E laptop");
		const device = await newDevicePage(browser, baseURL);
		await device.page.getByLabel("Name of this device").fill(laptop);
		await device.page.getByLabel("Pairing code").fill(code.toLowerCase());
		await device.page.getByRole("button", { name: "Connect", exact: true }).click();
		await expectSignedIn(device.page);

		await expect(owner.page.getByText(`${laptop} is connected`, { exact: true })).toBeVisible();
		// The code had the focus, and it is gone: the keyboard goes on from the button that showed it.
		await expect(owner.page.getByRole("button", { name: "Connect a device", exact: true })).toBeFocused();
		await expect(owner.page.getByTestId("device-list")).toContainText(laptop);

		const reused = await newDevicePage(browser, baseURL, `?pair=${code}`);
		await expect(reused.page.getByLabel("Pairing code")).toHaveValue(code);
		await reused.page.getByRole("button", { name: "Connect", exact: true }).click();
		await expect(
			reused.page.getByText("This code is wrong, already used or expired. Show a new one on the other device.", {
				exact: true,
			}),
		).toBeVisible();
		// The error belongs to the code, which is ready to be typed again.
		const refused = reused.page.getByLabel("Pairing code");
		await expect(refused).toHaveAccessibleDescription(
			"This code is wrong, already used or expired. Show a new one on the other device.",
		);
		await expect(refused).toHaveAttribute("aria-invalid", "true");
		await expect(refused).toBeFocused();
		await refused.fill("AAAA-AAAA");
		await expect(refused).not.toHaveAttribute("aria-invalid");

		expect(owner.errors).toEqual([]);
		expect(device.errors).toEqual([]);
		expect(reused.errors).toEqual([]);
		await Promise.all([owner.context.close(), device.context.close(), reused.context.close()]);
	});

	test("a signed-in device approves the code a new device shows", async ({ browser, baseURL }) => {
		const desktop = uniqueName("E2E desktop");
		const query = `?pair&device_name=${encodeURIComponent(desktop)}&device_kind=desktop`;
		const device = await newDevicePage(browser, baseURL, query);
		await expect(device.page.getByLabel("Name of this device")).toHaveValue(desktop);
		await device.page.getByRole("tab", { name: "Show a code" }).click();
		await device.page.getByRole("button", { name: "Show a code", exact: true }).click();
		const code = (await device.page.getByTestId("pairing-code").textContent()).trim();
		await expect(device.page.getByRole("img", { name: "QR code to approve this device" })).toBeVisible();

		const owner = await signedInContext(browser, baseURL);
		const ownerPage = await owner.newPage();
		const ownerErrors = watchPageErrors(ownerPage);
		await ownerPage.goto(`/settings/devices?approve=${code}`);
		await expectPageContentMounted(ownerPage);
		const approval = ownerPage.getByTestId("approve-device");
		await expect(approval.getByText(desktop, { exact: true })).toBeVisible();
		await approval.getByRole("button", { name: "Approve", exact: true }).click();
		await expect(ownerPage.getByText(`${desktop} is approved: it is logging in`, { exact: true })).toBeVisible();

		await expectSignedIn(device.page);
		const list = ownerPage.getByTestId("device-list");
		await expect(list.locator("> *", { hasText: desktop })).toContainText("Desktop");

		expect(ownerErrors).toEqual([]);
		expect(device.errors).toEqual([]);
		await Promise.all([owner.close(), device.context.close()]);
	});

	test("a device without a name is asked for one, in French", async ({ browser, baseURL }) => {
		const context = await browser.newContext({ baseURL });
		await context.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const page = await context.newPage();
		const errors = watchPageErrors(page);
		await page.goto("/login?pair=AAAA-AAAA");
		const name = page.getByLabel("Nom de cet appareil");
		await expect(name).not.toHaveValue("");
		await name.fill("");
		await expect(name).toHaveAccessibleDescription("Saisissez un nom pour cet appareil.");
		await page.getByLabel("Code d’appairage").fill("");
		await page.getByRole("button", { name: "Connecter", exact: true }).click();
		await expect(name).toBeFocused();
		await expect(page.getByLabel("Code d’appairage")).toHaveAccessibleDescription("Saisissez le code d’appairage.");
		expect(errors).toEqual([]);
		await context.close();
	});

	test("pairing that the server does not offer is said in French", async ({ browser, baseURL }) => {
		const refusal = {
			status: 409,
			json: { code: "PAIRING_UNAVAILABLE", error: "set a password or passkey before pairing devices" },
		};
		const reason = "L’appairage est disponible une fois un mot de passe ou une clé d’accès définis.";
		const context = await signedInContext(browser, baseURL);
		await context.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await context.route("**/api/auth/pairing/**", (route) => route.fulfill(refusal));
		const page = await context.newPage();
		const errors = watchPageErrors(page);
		await page.goto("/settings/devices");
		await expectPageContentMounted(page);

		const connect = page.getByTestId("connect-device");
		await connect.getByRole("button").click();
		await expect(connect.getByText(reason, { exact: true })).toBeVisible();
		const approve = page.getByTestId("approve-device");
		await approve.getByRole("button").click();
		await expect(approve.getByRole("textbox")).toBeFocused();
		await expect(approve.getByRole("textbox")).toHaveAccessibleDescription("Saisissez le code d’appairage.");
		await approve.getByRole("textbox").fill("AAAA-AAAA");
		await approve.getByRole("button").click();
		await expect(approve.getByText(reason, { exact: true })).toBeVisible();
		expect(errors).toEqual([]);
		await context.close();
	});

	test("the sessions say when in French, as a delay or as a date", async ({ browser, baseURL }) => {
		const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
		const device = { device_kind: "mobile", expires_at: "2099-01-01 10:00:00", current: false };
		const devices = [
			{ ...device, id: "new", device_name: "Tablette", created_at: ago(12), last_seen_at: ago(3) },
			{ ...device, id: "old", device_name: "Ordinateur", created_at: "2026-01-05T10:00:00Z", last_seen_at: null },
		];
		const context = await signedInContext(browser, baseURL);
		await context.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await context.route("**/api/auth/devices", (route) => route.fulfill({ json: { devices } }));
		const page = await context.newPage();
		const errors = watchPageErrors(page);
		await page.goto("/settings/devices");
		await expectPageContentMounted(page);
		const rows = page.getByTestId("device-list").locator("> *");
		await expect(rows.filter({ hasText: "Tablette" })).toContainText(
			"Connexion\u00a0: il y a 12 minutes · dernière activité\u00a0: il y a 3 minutes",
		);
		await expect(rows.filter({ hasText: "Ordinateur" })).toContainText(/Connexion\u00a0: 5 janv\. 2026/);
		expect(errors).toEqual([]);
		await context.close();
	});

	test("the time left of a code does not count the time the page was open", async ({ browser, baseURL }) => {
		const context = await browser.newContext({ baseURL });
		const page = await context.newPage();
		const errors = watchPageErrors(page);
		await page.clock.install();
		await page.route("**/api/auth/pairing/requests", (route) =>
			route.fulfill({ json: { code: "ABCD-1234", poll_token: "token", expires_in: 300 } }),
		);
		await page.route("**/api/auth/pairing/requests/poll", (route) => route.fulfill({ json: { status: "pending" } }));
		await page.goto("/login?pair");
		await page.getByRole("tab", { name: "Show a code" }).click();
		await page.clock.pauseAt(Date.now() + 120_000);
		await page.getByRole("button", { name: "Show a code", exact: true }).click();
		await expect(page.getByTestId("pairing-code-card")).toContainText("Expires in 5:00");
		await page.clock.runFor(2000);
		await expect(page.getByTestId("pairing-code-card")).toContainText("Expires in 4:58");
		expect(errors).toEqual([]);
		await context.close();
	});

	for (const { screen, width, height } of [
		{ screen: "a phone with its keyboard open", width: 375, height: 553 },
		{ screen: "a phone held sideways", width: 667, height: 320 },
	]) {
		test(`the whole pairing card can be reached on ${screen}`, async ({ browser, baseURL }) => {
			const device = await newDevicePage(browser, baseURL);
			await device.page.setViewportSize({ width, height });
			await device.page.getByRole("tab", { name: "Show a code" }).click();
			await device.page.getByRole("button", { name: "Show a code", exact: true }).click();
			await expect(device.page.getByTestId("pairing-code")).toBeVisible();

			const card = device.page.getByTestId("pair-this-device");
			await device.page.mouse.move(width / 2, height / 2);
			await device.page.mouse.wheel(0, -5000);
			await expect(device.page.getByTestId("entry-brand").locator("svg")).toBeInViewport({ ratio: 1 });
			await device.page.mouse.wheel(0, 5000);
			const last = card.getByRole("button").last();
			await expect(last).toBeInViewport({ ratio: 1 });
			await expect
				.poll(() => card.evaluate((box) => window.innerHeight - box.getBoundingClientRect().bottom))
				.toBeGreaterThanOrEqual(0);
			expect(device.errors).toEqual([]);
			await device.context.close();
		});
	}

	test("a denied device is told so and stays signed out", async ({ browser, baseURL }) => {
		const tablet = uniqueName("Unknown tablet");
		const device = await newDevicePage(browser, baseURL);
		await device.page.getByLabel("Name of this device").fill(tablet);
		await device.page.getByRole("tab", { name: "Show a code" }).click();
		await device.page.getByRole("button", { name: "Show a code", exact: true }).click();
		const code = (await device.page.getByTestId("pairing-code").textContent()).trim();

		const owner = await signedInPage(browser, baseURL);
		await owner.page.getByLabel("Code shown on the new device").fill(code);
		await owner.page.getByRole("button", { name: "Check", exact: true }).click();
		await expect(owner.page.getByRole("region", { name: tablet, exact: true })).toBeFocused();
		await owner.page.getByRole("button", { name: "Deny", exact: true }).click();
		await expect(owner.page.getByText(`${tablet} was denied`, { exact: true })).toBeVisible();
		await expect(owner.page.getByLabel("Code shown on the new device")).toBeFocused();

		await expect(device.page.getByText("The request was denied.", { exact: true })).toBeVisible();
		await expect(device.page.getByRole("button", { name: "Show a code", exact: true })).toBeFocused();
		const status = await device.page.request.get("/api/auth/status");
		expect((await status.json()).authenticated).toBeFalsy();

		expect(owner.errors).toEqual([]);
		expect(device.errors).toEqual([]);
		await Promise.all([owner.context.close(), device.context.close()]);
	});

	test("signing a device out drops its session", async ({ browser, baseURL }) => {
		const owner = await signedInPage(browser, baseURL);
		await owner.page.getByRole("button", { name: "Connect a device", exact: true }).click();
		const code = (await owner.page.getByTestId("pairing-code").textContent()).trim();

		const phone = uniqueName("Phone to revoke");
		const device = await newDevicePage(browser, baseURL);
		await device.page.getByLabel("Name of this device").fill(phone);
		await device.page.getByLabel("Pairing code").fill(code);
		await device.page.getByRole("button", { name: "Connect", exact: true }).click();
		await expectSignedIn(device.page);

		await owner.page.reload();
		await expectPageContentMounted(owner.page);
		const row = owner.page.getByTestId("device-list").locator("> *", { hasText: phone });
		await rowButton(row, "Log out").click();
		await owner.page.getByRole("alertdialog").getByRole("button", { name: "Log out", exact: true }).click();
		await expect(row).toHaveCount(0);

		await expect.poll(() => new URL(device.page.url()).pathname, { timeout: 15_000 }).toBe("/login");
		const status = await device.page.request.get("/api/auth/status");
		expect((await status.json()).authenticated).toBeFalsy();

		expect(owner.errors).toEqual([]);
		expect(device.errors).toEqual([]);
		await Promise.all([owner.context.close(), device.context.close()]);
	});
	test("a refused sign-out stays said in the row while the list is read again", async ({ browser, baseURL }) => {
		const owner = await signedInPage(browser, baseURL);
		const devices = Array.from({ length: 10 }, (_, index) => ({
			id: `device-${index + 1}`,
			device_name: `Tablet ${index + 1}`,
			device_kind: "mobile",
			created_at: "2026-12-01 10:00:00",
			last_seen_at: null,
			expires_at: "2027-01-01 10:00:00",
			current: false,
		}));
		let readings = 0;
		await owner.page.route("**/api/auth/devices", (route) => {
			readings += 1;
			return route.fulfill({ json: { devices } });
		});
		await owner.page.route("**/api/auth/devices/*", (route) =>
			route.fulfill({ status: 500, json: { error: "database is locked" } }),
		);
		await owner.page.reload();
		await expectPageContentMounted(owner.page);

		const row = owner.page.getByRole("listitem").filter({ hasText: "Tablet 10" });
		await rowButton(row, "Log out").click();
		await owner.page.getByRole("alertdialog").getByRole("button", { name: "Log out", exact: true }).click();
		await expect(row.getByRole("alert")).toContainText("“Tablet 10” could not be logged out");
		await expect(row.getByRole("alert")).toBeInViewport();
		const before = readings;
		await expect.poll(() => readings, { timeout: 15_000 }).toBeGreaterThan(before + 1);
		await expect(row.getByRole("alert")).toContainText("database is locked");
		expect(owner.errors).toEqual([]);
		await owner.context.close();
	});

	test("the mobile app's name is the default when it reaches pairing from the sign-in page", async ({
		browser,
		baseURL,
	}) => {
		const context = await browser.newContext({ baseURL });
		await context.addInitScript(() => {
			window.__ANTRE_APP__ = Object.freeze({ platform: "ios", deviceName: "Antre on iPhone", startPresence() {} });
		});
		const page = await context.newPage();
		const errors = watchPageErrors(page);
		await page.goto("/login?pair");

		await expect(page.getByLabel("Name of this device")).toHaveValue("Antre on iPhone");
		expect(errors).toEqual([]);
		await context.close();
	});
});
