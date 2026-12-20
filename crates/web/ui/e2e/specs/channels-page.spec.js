const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { holdRpc, mockRpcs } = require("../mock-rpc");

const MATRIX = {
	type: "matrix",
	account_id: "family-bot",
	name: "Family bot",
	status: "disconnected",
	details: "no account info",
	extra: {
		matrix: {
			user_id: "@family-bot:example.com",
			verification_state: "unverified",
			ownership_mode: "antre_owned",
			auth_mode: "password",
			recovery_state: "incomplete",
		},
	},
};
const DISCORD = { type: "discord", account_id: "team-bot", name: "Team bot", status: "connected", config: {} };
const ALICE = { peer_id: "42", sender_name: "Alice", username: "alice", message_count: 3, allowed: true };

/** The calls that wait for `answerHeld` when a test gives them no answer. */
const HELD = ["channels.status", "channels.remove", "channels.update", "channels.oauth_start"];
let held = {};
let rpc;

/** The page of a server that gives these answers. */
async function serve(page, answers) {
	held = {};
	for (const method of HELD) held[method] = await holdRpc(page, method);
	rpc = await mockRpcs(page, answers);
	await navigateAndWait(page, "/settings/channels");
}

async function leavePage(page) {
	await page.locator('[data-section="notifications"]').click();
	await expect(page).toHaveURL(/\/settings\/notifications$/);
}

async function comeBack(page) {
	await page.locator('[data-section="channels"]').click();
	await expect(page).toHaveURL(/\/settings\/channels$/);
}

/** Answers the call that waited, and the next ones too. */
async function answerHeld(page, method, answer) {
	await held[method].answer(answer);
	await mockRpcs(page, { [method]: answer });
}

const listOf = (...channels) => ({ channels });
const refusal = (reason) => ({ __error: { code: "INTERNAL", message: reason } });

test.describe("Channels page", () => {
	test("the list waits, says why it could not be read, and is read again on request", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await serve(page, {});
		const panel = page.getByRole("tabpanel");
		await expect(panel.getByRole("status")).toBeVisible();
		await expect(panel.getByText("No channels yet", { exact: true })).toHaveCount(0);

		await serve(page, { "channels.status": refusal("database is locked") });
		const failure = panel.getByRole("alert").filter({ hasText: "Could not load the channels" });
		await expect(failure).toContainText("database is locked");
		await expect(panel.getByText("No channels yet", { exact: true })).toHaveCount(0);

		await mockRpcs(page, { "channels.status": listOf(DISCORD) });
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(panel.getByText("Team bot", { exact: true })).toBeVisible();
		await expect(failure).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("an answer that comes after a newer one does not replace it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await serve(page, {});
		await waitForWsConnected(page);
		await leavePage(page);
		const status = held["channels.status"];
		const before = status.count();
		await comeBack(page);
		await expect.poll(() => status.count()).toBeGreaterThan(before);

		const newest = status.count() - 1;
		const channel = page.getByRole("tabpanel").getByText("Team bot", { exact: true });
		await status.answer(listOf(DISCORD), newest);
		await expect(channel).toBeVisible();
		for (let index = 0; index < newest; index += 1) await status.answer(listOf(), index);
		await expect(channel).toBeVisible();
		await expect(page.getByText("No channels yet", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("removing a channel says what is lost, and a refusal is not silent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await serve(page, { "channels.status": listOf(DISCORD), "channels.remove": refusal("channel is busy") });
		await page.getByRole("button", { name: "Delete team-bot", exact: true }).click();

		const question = page.getByRole("alertdialog");
		await expect(question).toContainText("Team bot");
		await expect(question).toContainText("Its credentials, settings and allowlist are deleted from Antre's database.");
		await expect(question).toContainText("If the channel is also declared in antre.toml, delete it there too");
		expect(rpc.params("channels.remove")).toEqual([]);
		await question.getByRole("button", { name: "Delete the channel", exact: true }).click();

		await expect(page.getByText("Could not delete “Team bot”: channel is busy", { exact: true })).toBeVisible();
		await expect(page.getByRole("tabpanel").getByText("Team bot", { exact: true })).toBeVisible();
		expect(rpc.params("channels.remove")).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("after a removal the focus goes to the next channel, then to the first service to connect", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const other = { ...DISCORD, account_id: "other-bot", name: "Other bot" };
		const removed = {};
		await serve(page, { "channels.status": listOf(DISCORD, other), "channels.remove": removed });
		const remove = async (name, left) => {
			await page.getByRole("button", { name: `Delete ${name}`, exact: true }).click();
			await mockRpcs(page, { "channels.status": listOf(...left) });
			await page.getByRole("button", { name: "Delete the channel", exact: true }).click();
		};

		await remove("team-bot", [other]);
		await expect(page.getByRole("button", { name: "Edit other-bot", exact: true })).toBeFocused();
		await remove("other-bot", []);
		await expect(page.getByRole("button", { name: "Connect Telegram", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	for (const [type, lost] of [
		["whatsapp", "its pairing keys are deleted: to use it again, you will have to scan a new code"],
		["matrix", "messages that only Antre could decrypt can no longer be read"],
	]) {
		test(`the question before removing a ${type} channel says what goes with its keys`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await serve(page, { "channels.status": listOf({ ...DISCORD, type }) });
			await page.getByRole("button", { name: "Delete team-bot", exact: true }).click();
			const question = page.getByRole("alertdialog");
			await expect(question).toContainText("Its credentials, settings and allowlist are deleted");
			await expect(question).toContainText(lost);
			expect(pageErrors).toEqual([]);
		});
	}

	test("what a removal left stays on the page, with what to do, until it is dismissed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// The same name on two services: each one keeps its own notice.
		const whatsApp = { ...DISCORD, type: "whatsapp", account_id: "wa", name: "Family" };
		const matrix = { ...DISCORD, type: "matrix", account_id: "mx", name: "Family" };
		const warnings = {
			whatsapp: [
				{ code: "sign_out_failed", message: "Antre could not log out of WhatsApp: WhatsApp cannot be reached." },
				{ code: "files_kept", message: "these files were not deleted: /data/whatsapp/wa (permission denied)" },
			],
			matrix: [
				{ code: "session_kept", message: "Antre did not log out of Matrix: its access token comes from another app." },
				{ code: "settings_kept", message: "the settings were not deleted: database is locked" },
				{ code: "of_tomorrow", message: "the server says something new" },
			],
		};
		let left = [whatsApp, matrix];
		await serve(page, {
			"channels.status": () => listOf(...left),
			"channels.remove": ({ type, account_id }) => {
				left = left.filter((channel) => channel.account_id !== account_id);
				return { removed: account_id, type, warnings: warnings[type] };
			},
		});
		const panel = page.getByRole("tabpanel");
		const notice = (text) => panel.locator(".an-banner").filter({ hasText: text });
		const remove = async (name) => {
			await page.getByRole("button", { name: `Delete ${name}`, exact: true }).click();
			await page.getByRole("button", { name: "Delete the channel", exact: true }).click();
		};

		await remove("wa");
		const phone = notice("unlink it in WhatsApp, under Settings › Linked devices");
		await expect(phone).toContainText("“Family” is deleted, but it left something behind");
		await expect(phone).toContainText("Some of its files are still on the machine that runs Antre.");
		await expect(phone.getByText(/permission denied/)).toBeHidden();
		await phone.getByText("Details", { exact: true }).click();
		await expect(phone.getByText(/\/data\/whatsapp\/wa \(permission denied\)/)).toBeVisible();

		await remove("mx");
		const session = notice("The Matrix session stays open, because its access token comes from another app.");
		await expect(session).toContainText("the channel comes back when Antre restarts. Delete it again then.");
		await expect(session).toContainText("the server says something new");
		await expect(phone).toBeVisible();

		await leavePage(page);
		left = [whatsApp];
		await comeBack(page);
		await expect(page.getByRole("button", { name: "Delete wa", exact: true })).toBeVisible();
		await expect(phone, "the channel is back").toHaveCount(0);
		await expect(session).toBeVisible();
		await leavePage(page);
		left = [];
		await comeBack(page);
		await phone.getByRole("button", { name: "Dismiss", exact: true }).click();
		await expect(phone).toHaveCount(0);
		await expect(session).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a removal has more time to answer than the other calls", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.clock.install();
		await serve(page, { "channels.status": listOf(DISCORD) });
		await page.getByRole("button", { name: "Delete team-bot", exact: true }).click();
		await page.getByRole("button", { name: "Delete the channel", exact: true }).click();
		const row = page.getByRole("tabpanel").getByRole("listitem").filter({ hasText: "Team bot" });
		await expect(row.getByText("Deleting…", { exact: true })).toBeVisible();
		await expect.poll(() => held["channels.remove"].count()).toBe(1);

		// The server can spend several seconds on logging out of a service that does not answer.
		await page.clock.runFor(20_000);
		await expect(row.getByText("Deleting…", { exact: true })).toBeVisible();
		await expect(page.getByText(/^Could not delete/)).toHaveCount(0);

		await mockRpcs(page, { "channels.status": listOf() });
		await answerHeld(page, "channels.remove", { removed: "team-bot", type: "discord" });
		await expect(page.getByText("No channels yet", { exact: true })).toBeVisible();
		await expect(page.getByText(/left something behind/)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a channel that is being removed says so and cannot be removed twice", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await serve(page, { "channels.status": listOf(DISCORD) });
		const row = page.getByRole("tabpanel").getByRole("listitem").filter({ hasText: "Team bot" });
		const remove = row.getByRole("button", { name: "Delete team-bot", exact: true });
		await remove.click();
		await page.getByRole("button", { name: "Delete the channel", exact: true }).click();

		await expect(row.getByText("Deleting…", { exact: true })).toBeVisible();
		await expect(remove).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		await row.getByRole("button", { name: "Edit team-bot", exact: true }).click({ force: true });
		await expect(page.getByRole("dialog")).toHaveCount(0);

		await answerHeld(page, "channels.remove", refusal("channel is busy"));
		await expect(row.getByText("Connected", { exact: true })).toBeVisible();
		await remove.click();
		await expect(page.getByRole("alertdialog")).toBeVisible();
		expect(rpc.params("channels.remove")).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("Retry keeps the focus while it works, then gives it to the list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await serve(page, { "channels.status": refusal("database is locked") });
		const failure = page.getByRole("alert").filter({ hasText: "Could not load the channels" });
		const retry = failure.getByRole("button");
		await expect(retry).toHaveText("Retry");
		held["channels.status"] = await holdRpc(page, "channels.status");
		await retry.focus();
		await page.keyboard.press("Enter");
		await expect(retry).toHaveAttribute("aria-busy", "true");
		await expect(retry).toBeFocused();

		await answerHeld(page, "channels.status", refusal("database is still locked"));
		await expect(failure).toContainText("database is still locked");
		await expect(retry).not.toHaveAttribute("aria-busy", "true");
		await expect(retry).toBeFocused();

		await mockRpcs(page, { "channels.status": listOf(DISCORD) });
		await page.keyboard.press("Enter");
		await expect(failure).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Edit team-bot", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test.describe("Matrix sign-in in another tab", () => {
		const STARTED = { auth_url: "https://example.com/sign-in" };

		async function openMatrixDialog(page, answers) {
			await serve(page, { "channels.status": listOf(), ...answers });
			await page.evaluate(() => {
				window.__opened = [];
				window.open = (address) => {
					window.__opened.push(address);
					return null;
				};
			});
			await page.clock.install();
			await page.getByRole("button", { name: "Connect Matrix", exact: true }).click();
			return page.getByRole("dialog");
		}

		const signIn = (dialog) => dialog.getByRole("button", { name: "Log in with OIDC", exact: true });
		const cancel = (dialog) => dialog.getByRole("button", { name: "Cancel", exact: true });

		test("its channel shows by itself, even after the dialog and the page were left", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const dialog = await openMatrixDialog(page, { "channels.oauth_start": STARTED });
			await signIn(dialog).click();
			await expect(dialog.getByRole("button", { name: "Waiting for the OIDC login…", exact: true })).toBeVisible();
			const [params] = rpc.params("channels.oauth_start");
			const before = rpc.params("channels.status").length;
			await page.clock.runFor(3000);
			expect(rpc.params("channels.status").length).toBeGreaterThan(before);

			await cancel(dialog).click();
			await leavePage(page);
			const after = rpc.params("channels.status").length;
			await page.clock.runFor(5000);
			expect(rpc.params("channels.status")).toHaveLength(after);

			await comeBack(page);
			await expect(page.getByText("No channels yet", { exact: true })).toBeVisible();
			const family = { ...MATRIX, account_id: params.account_id, status: "connected" };
			await mockRpcs(page, { "channels.status": listOf(family) });
			await page.clock.runFor(2000);
			await expect(page.getByText("Family bot", { exact: true })).toBeVisible();
			const done = rpc.params("channels.status").length;
			await page.clock.runFor(5000);
			expect(rpc.params("channels.status")).toHaveLength(done);
			expect(pageErrors).toEqual([]);
		});

		test("cancelled before it started, it opens no tab and asks nothing more", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const dialog = await openMatrixDialog(page, {});
			await signIn(dialog).click();
			await expect.poll(() => rpc.params("channels.oauth_start")).toHaveLength(1);
			await cancel(dialog).click();
			await leavePage(page);
			const before = rpc.params("channels.status").length;
			await answerHeld(page, "channels.oauth_start", STARTED);
			await page.clock.runFor(5000);
			expect(await page.evaluate(() => window.__opened)).toEqual([]);
			expect(rpc.params("channels.status")).toHaveLength(before);
			expect(pageErrors).toEqual([]);
		});

		test("the form is free again after Cancel, and with another way to sign in", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const dialog = await openMatrixDialog(page, { "channels.oauth_start": STARTED });
			const waiting = dialog.getByRole("button", { name: "Waiting for the OIDC login…", exact: true });
			await signIn(dialog).click();
			await expect(waiting).toBeVisible();
			await cancel(dialog).click();
			await page.getByRole("button", { name: "Connect Matrix", exact: true }).click();
			await signIn(dialog).click();
			await expect(waiting).toBeVisible();
			expect(rpc.params("channels.oauth_start")).toHaveLength(2);

			await dialog.locator('select[data-field="authMode"]').selectOption("password");
			const connect = dialog.getByRole("button", { name: "Connect Matrix", exact: true });
			await expect(connect).not.toHaveAttribute("aria-disabled", "true");
			expect(pageErrors).toEqual([]);
		});

		test("without an answer the dialog says after two minutes that it stopped waiting", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const dialog = await openMatrixDialog(page, { "channels.oauth_start": STARTED });
			await signIn(dialog).click();
			await expect(dialog.getByRole("button", { name: "Waiting for the OIDC login…", exact: true })).toBeVisible();
			await page.clock.runFor(125_000);
			await expect(dialog.getByRole("alert")).toHaveText("The OIDC login took too long. Try again.");
			await expect(signIn(dialog)).toBeVisible();
			expect(pageErrors).toEqual([]);
		});
	});

	test("the senders of a removed channel make place for those of the next one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const other = { ...DISCORD, account_id: "other-bot", name: "Other bot" };
		const bob = { ...ALICE, peer_id: "43", sender_name: "Bob", username: "bob", allowed: false };
		await serve(page, {
			"channels.status": listOf(DISCORD, other),
			"channels.senders.list": { senders: [ALICE] },
			"channels.remove": {},
		});
		await page.getByRole("tab", { name: /^Senders/ }).click();
		const account = page.getByRole("combobox", { name: "Channel", exact: true });
		await expect(account).toHaveValue("discord::team-bot");
		await expect(page.getByText("Alice", { exact: true })).toBeVisible();

		await page.getByRole("tab", { name: /^Channels/ }).click();
		await page.getByRole("button", { name: "Delete team-bot", exact: true }).click();
		await mockRpcs(page, {
			"channels.status": listOf(other),
			"channels.senders.list": { senders: [bob] },
		});
		await page.getByRole("button", { name: "Delete the channel", exact: true }).click();
		await expect(page.getByText("Team bot", { exact: true })).toHaveCount(0);

		await page.getByRole("tab", { name: /^Senders/ }).click();
		await expect(account).toHaveValue("discord::other-bot");
		await expect(page.getByText("Alice", { exact: true })).toHaveCount(0);
		await page.getByRole("button", { name: "Approve", exact: true }).click();
		await expect(page.getByRole("dialog", { name: "Approve Bob" })).toBeVisible();
		expect(rpc.params("channels.senders.list").at(-1)).toMatchObject({ account_id: "other-bot" });
		expect(pageErrors).toEqual([]);
	});

	test("the late answer to a save leaves the next dialog alone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const other = { ...DISCORD, account_id: "other-bot", name: "Other bot" };
		await serve(page, { "channels.status": listOf(DISCORD, other) });
		const dialog = page.getByRole("dialog");
		const save = dialog.getByRole("button", { name: "Save changes", exact: true });
		const openNext = async () => {
			await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
			await page.getByRole("button", { name: "Edit other-bot", exact: true }).click();
			await dialog.getByLabel("Bot token", { exact: true }).fill("typed-token");
		};
		await page.getByRole("button", { name: "Edit team-bot", exact: true }).click();
		await save.click();
		await openNext();
		await answerHeld(page, "channels.update", refusal("token was revoked"));
		await expect(page.getByTestId("toast")).toContainText("Could not save “Team bot”: token was revoked");
		await expect(dialog.getByLabel("Bot token", { exact: true })).toHaveValue("typed-token");

		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		held["channels.update"] = await holdRpc(page, "channels.update");
		await page.getByRole("button", { name: "Edit team-bot", exact: true }).click();
		await save.click();
		await openNext();
		const lists = rpc.params("channels.status").length;
		await answerHeld(page, "channels.update", {});
		await expect.poll(() => rpc.params("channels.status").length).toBeGreaterThan(lists);
		await expect(dialog.getByLabel("Bot token", { exact: true })).toHaveValue("typed-token");
		expect(pageErrors).toEqual([]);
	});

	test("denying a sender is confirmed by the server before the page says so", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await serve(page, {
			"channels.status": listOf(DISCORD),
			"channels.senders.list": refusal("no such account"),
			"channels.senders.deny": refusal("allowlist is read-only"),
		});
		await page.getByRole("tab", { name: "Senders" }).click();
		const failure = page.getByRole("alert").filter({ hasText: "Could not load the senders" });
		await expect(failure).toContainText("no such account");
		await expect(page.getByText("Nobody has written on this channel yet.", { exact: true })).toHaveCount(0);
		await mockRpcs(page, { "channels.senders.list": { senders: [ALICE] } });
		await failure.getByRole("button", { name: "Retry", exact: true }).click();

		const deny = page.getByRole("button", { name: "Deny", exact: true });
		await deny.click();
		await expect(page.getByText("Could not deny Alice: allowlist is read-only", { exact: true })).toBeVisible();
		await mockRpcs(page, { "channels.senders.deny": {} });
		await deny.click();
		await expect(page.getByText("Alice is no longer on the allowlist", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("beside existing channels, the services wait behind one button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await serve(page, { "channels.status": listOf(DISCORD) });
		const telegram = page.getByRole("button", { name: "Connect Telegram", exact: true });
		await expect(page.getByRole("tabpanel").getByText("Team bot", { exact: true })).toBeVisible();
		await expect(telegram).toHaveCount(0);

		await page.getByRole("button", { name: "Connect a channel", exact: true }).click();
		await page
			.getByRole("dialog", { name: "Connect a channel", exact: true })
			.getByRole("button", { name: "Connect Telegram", exact: true })
			.click();
		await expect(page.getByRole("dialog")).toHaveCount(1);
		await expect(page.getByRole("dialog", { name: "Connect Telegram", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the buttons that connect a service wait for the server to come back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await serve(page, { "channels.status": listOf() });
		const connect = page.getByRole("button", { name: "Connect Telegram", exact: true });
		await expect(connect).toBeEnabled();
		await page.evaluate(async () => {
			const { href } = new URL(document.querySelector('script[type="module"][src*="js/app.js"]').src);
			const state = await import(`${href.slice(0, href.indexOf("js/app.js"))}js/state.js`);
			state.setConnected(false);
		});
		await expect(connect).toBeDisabled();
		await expect(page.getByText(/^Connection to Antre lost\./)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the names of the services are level, also beside one that takes two lines", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 1400, height: 800 });
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await serve(page, { "channels.status": listOf() });
		const middle = async (service) => {
			const card = page.getByRole("button", { name: `Connecter ${service}`, exact: true });
			const { y, height } = await card.getByText(`Connecter ${service}`, { exact: true }).boundingBox();
			return { text: y + height / 2, lines: Math.round(height / 20), card: await card.boundingBox() };
		};
		const teams = await middle("Microsoft Teams");
		const telegram = await middle("Telegram");
		expect([teams.lines, telegram.lines, teams.card.y]).toEqual([2, 1, telegram.card.y]);
		expect(Math.abs(teams.text - telegram.text)).toBeLessThanOrEqual(1);
		expect(pageErrors).toEqual([]);
	});

	test("states and senders are worded in the language of the interface", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await serve(page, {
			"channels.status": listOf(MATRIX, DISCORD),
			"channels.senders.list": { senders: [{ ...ALICE, allowed: false, otp_pending: { code: "954502" } }] },
		});
		const rows = page.getByRole("tabpanel").getByRole("listitem");
		const matrix = rows.filter({ hasText: "Family bot" });
		await expect(matrix.getByText("Déconnecté", { exact: true })).toBeVisible();
		await expect(matrix).toContainText("non vérifié");
		await expect(matrix).toContainText("incomplète");
		await expect(matrix).toContainText("Connexion permanente");
		const discord = rows.filter({ hasText: "Team bot" });
		await expect(discord.getByText("Connecté", { exact: true })).toBeVisible();

		await discord.getByRole("button", { name: "Supprimer team-bot", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Supprimer le canal «\u00a0Team bot\u00a0»\u00a0?" });
		await expect(question).toContainText("sont supprimés de la base de données d’Antre");
		await expect(question).toContainText("Si le canal est aussi déclaré dans antre.toml");
		await question.getByRole("button", { name: "Annuler", exact: true }).click();

		await page.getByRole("tab", { name: "Expéditeurs" }).click();
		await expect(page.getByText("En attente d’approbation", { exact: true })).toBeVisible();
		await expect(page.getByText("954502", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
