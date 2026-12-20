const { expect, test } = require("../base-test");
const {
	expectNoPageHorizontalOverflow,
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");
const { CHOICES, mockRpcs } = require("../account-mocks");
const { holdRpc } = require("../mock-rpc");

const KIMI = "kimi-code::kimi-k3";
const GLM = "zai-code::glm-5.3";

async function openChat(page, handlers = {}, model = KIMI) {
	// Other specs share this session and may have left a model on it.
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await expectRpcOk(page, "sessions.patch", { key: "main", model: "" });
	await page.addInitScript((id) => localStorage.setItem("antre-model", id), model);
	const rpc = await mockRpcs(page, {
		"sessions.patch": { ok: true },
		"models.resolve": ({ query }) => ({
			model: { id: query.includes("glm") ? GLM : KIMI },
			others: [],
		}),
		...handlers,
	});
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
	await expect(page.locator("#modelComboBtn")).toHaveText(model === KIMI ? "Kimi K3" : "GLM 5.3");
	return rpc;
}

function chip(page) {
	return page.locator("#composerAccountMount").getByRole("button");
}

/** The session row as the server sends it after its account was deleted. */
function patchSession(page, fields) {
	return page.evaluate(async (changes) => {
		const { sessionStore } = await import("/assets/js/stores/session-store.js");
		const session = sessionStore.activeSession.value;
		session.update({ ...session.toMeta(), ...changes });
	}, fields);
}

test.describe("the account in the chat", () => {
	test("the composer picks an account and sends it with the session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);
		await expect(chip(page)).toHaveAccessibleName("Account: Automatic");
		await chip(page).click();
		const menu = page.getByRole("menu", { name: "Account", exact: true });
		await expect(menu.getByText("Moves to the next account at a limit.", { exact: true })).toBeVisible();
		await expect(menu).toContainText("Weekly quota used up until");
		await menu.getByText("Work", { exact: true }).click();
		await expect(chip(page)).toHaveAccessibleName("Account: Work");
		expect(rpc.params("sessions.patch").at(-1)).toEqual({ key: "main", model: KIMI, accountId: "acc_work" });

		await chip(page).click();
		await menu.getByText("Automatic", { exact: true }).click();
		await expect(chip(page)).toHaveAccessibleName("Account: Automatic");
		expect(rpc.params("sessions.patch").at(-1)).toEqual({ key: "main", model: KIMI, accountId: null });
		expect(pageErrors).toEqual([]);
	});

	test("a provider with one account shows no choice, and changing provider resets it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		await chip(page).click();
		await page.getByRole("menu").getByText("Work", { exact: true }).click();
		await expect(chip(page)).toHaveAccessibleName("Account: Work");

		await page.locator("#modelComboBtn").click();
		await page
			.getByRole("listbox", { name: "Choose a model or a coding agent", exact: true })
			.getByText("GLM 5.3", { exact: true })
			.click();
		await expect(chip(page)).toHaveCount(0);
		await page.locator("#modelComboBtn").click();
		await page
			.getByRole("listbox", { name: "Choose a model or a coding agent", exact: true })
			.getByText("Kimi K3", { exact: true })
			.click();
		await expect(chip(page)).toHaveAccessibleName("Account: Automatic");
		expect(pageErrors).toEqual([]);
	});

	test("a refused change goes back to the previous account", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page, {
			"sessions.patch": ({ accountId }) => (accountId ? { __error: "unknown account" } : { ok: true }),
		});
		await chip(page).click();
		await page.getByRole("menu").getByText("Work", { exact: true }).click();
		await expect(page.getByText("Could not save the account: unknown account", { exact: true })).toBeVisible();
		await expect(chip(page)).toHaveAccessibleName("Account: Automatic");
		expect(pageErrors).toEqual([]);
	});

	test("a message carries the chosen account", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page, { "chat.send": { ok: true, runId: "run-accounts" } });
		await chip(page).click();
		await page.getByRole("menu").getByText("Work", { exact: true }).click();
		await page.locator("#chatInput").fill("hello");
		await page.locator("#sendBtn").click();
		await expect.poll(() => rpc.params("chat.send").length).toBe(1);
		expect(rpc.params("chat.send")[0]).toMatchObject({ model: KIMI, accountId: "acc_work" });
		expect(pageErrors).toEqual([]);
	});

	test("the choices follow the server when an account is added or deleted", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let choices = CHOICES;
		const rpc = await openChat(page, { "providers.accounts.choices": () => choices });
		await expect(chip(page)).toBeVisible();
		choices = { providers: {} };
		rpc.emit("providers.accounts.changed");
		await expect(chip(page)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a deleted account is announced and the composer still works", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);
		await patchSession(page, { accountId: "acc_old", accountRemovedLabel: "Old" });
		const notice = page.getByTestId("account-removed");
		await expect(
			notice.getByText("The account Old was deleted. This session now uses Automatic.", { exact: true }),
		).toBeVisible();
		const [under, over] = [await page.locator("#chatInput").boundingBox(), await notice.boundingBox()];
		expect(under.y - over.y - over.height).toBeGreaterThanOrEqual(8);
		await page.locator("#chatInput").fill("still typing");
		await expect(page.locator("#sendBtn")).toBeEnabled();

		await notice.getByRole("button", { name: "Account: Automatic", exact: true }).click();
		await page.getByRole("menu").getByText("Work", { exact: true }).click();
		await expect(notice).toHaveCount(0);
		expect(rpc.params("sessions.patch").at(-1)).toMatchObject({ key: "main", accountId: "acc_work" });

		await patchSession(page, { accountId: "acc_old", accountRemovedLabel: "Old" });
		await notice.getByRole("button", { name: "Keep Automatic", exact: true }).press("Enter");
		await expect(notice).toHaveCount(0);
		await expect(page.locator("#chatInput")).toBeFocused();
		expect(rpc.params("sessions.patch").at(-1)).toMatchObject({ key: "main", accountId: null });
		expect(pageErrors).toEqual([]);
	});

	test("a turn that lost its account says so in the conversation", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);
		rpc.emit("chat", {
			sessionKey: "main",
			state: "notice",
			title: "Account deleted",
			message: "server text",
			accountRemovedLabel: "Old",
		});
		await expect(page.locator("#messages .msg.system").last()).toHaveText(
			"The account Old was deleted. This session now uses Automatic.",
		);
		expect(pageErrors).toEqual([]);
	});

	test("the notice stays when the provider is down to one account", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page, { "providers.accounts.choices": { providers: {} } });
		await patchSession(page, { accountId: "acc_old", accountRemovedLabel: "Old" });
		const notice = page.getByTestId("account-removed");
		await expect(notice).toBeVisible();
		await expect(notice.getByRole("button")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("/model completes the model, then the account", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page, {}, GLM);
		const input = page.locator("#chatInput");
		const rows = page.getByRole("listbox", { name: "Commands", exact: true }).getByRole("option");
		await input.pressSequentially("/model kim");
		await expect(rows).toHaveCount(1);
		await input.press("Tab");
		await expect(input).toHaveValue(`/model ${KIMI} `);
		await expect(rows).toHaveCount(3);
		await expect(rows.nth(0)).toContainText("auto-account");
		await expect(rows.nth(2)).toContainText("Weekly quota used up until");
		await input.pressSequentially("w");
		await expect(rows).toHaveCount(1);
		await input.press("ArrowDown");
		await input.press("Enter");
		await expect(page.getByText(`Model: ${KIMI}, account: Work.`, { exact: true })).toBeVisible();
		await expect(chip(page)).toHaveAccessibleName("Account: Work");
		expect(rpc.params("models.resolve").at(-1)).toEqual({ query: KIMI });
		expect(rpc.params("sessions.patch").at(-1)).toEqual({ key: "main", model: KIMI, accountId: "acc_work" });

		await input.fill("/model auto-account");
		await input.press("Enter");
		await expect(page.getByText("Account set to Automatic.", { exact: true })).toBeVisible();
		await expect(chip(page)).toHaveAccessibleName("Account: Automatic");

		await input.fill(`/model ${KIMI} nobody`);
		await input.press("Enter");
		await expect(page.getByText("kimi-code has no account “nobody”.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("Enter runs /model as typed when no completion is picked", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);
		const input = page.locator("#chatInput");
		await input.pressSequentially("/model glm");
		await expect(page.getByRole("listbox", { name: "Commands", exact: true }).getByRole("option")).toHaveCount(1);
		await input.press("Enter");
		await expect(page.locator("#modelComboBtn")).toHaveText("GLM 5.3");
		expect(rpc.params("models.resolve")).toEqual([{ query: "glm" }]);
		expect(pageErrors).toEqual([]);
	});

	test("/model changes the session it was typed in, even once another one is open", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);
		const resolve = await holdRpc(page, "models.resolve");
		await page.locator("#chatInput").fill("/model glm");
		await page.locator("#chatInput").press("Enter");
		await expect.poll(resolve.count).toBe(1);
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("session:other"));
		await waitForChatSessionReady(page);
		const shown = await page.locator("#modelComboBtn").textContent();
		await resolve.answer({ model: { id: GLM }, others: [] });
		await expect(page.getByTestId("toast").getByText(/^In “main”: Model: zai-code::glm-5\.3/)).toBeVisible();
		expect(rpc.params("sessions.patch").at(-1)).toEqual({ key: "main", model: GLM });
		await expect(page.locator("#modelComboBtn")).toHaveText(shown);
		expect(pageErrors).toEqual([]);
	});

	test("a reply names its account only when the provider has several", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);
		const reply = (runId, model, provider, accountLabel) =>
			rpc.emit("chat", {
				sessionKey: "main",
				state: "final",
				runId,
				text: `answer ${runId}`,
				model,
				provider,
				accountId: `acc_${accountLabel.toLowerCase()}`,
				accountLabel,
				inputTokens: 10,
				outputTokens: 5,
			});
		reply("one", KIMI, "kimi-code", "Work");
		reply("two", GLM, "zai-code", "Solo");
		const footers = page.locator(".msg-model-footer");
		await expect(footers).toHaveCount(2);
		await footers.nth(0).getByText("Kimi K3", { exact: true }).hover();
		await expect(page.getByRole("tooltip")).toHaveText(KIMI);
		await expect(footers.nth(0)).toContainText("kimi-code · Work");
		await footers.nth(1).getByText("GLM 5.3", { exact: true }).hover();
		await expect(page.getByRole("tooltip")).toHaveText(GLM);
		await expect(footers.nth(1)).not.toContainText("Solo");
		expect(pageErrors).toEqual([]);
	});

	test("a quota wait, a failover and an error card name the account", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);
		const work = { id: "acc_work", slug: "work", label: "Work" };
		const until = Date.now() + 3_600_000;
		rpc.emit("chat", {
			sessionKey: "main",
			state: "provider_failover",
			runId: "run-f",
			provider: "kimi-code",
			account: work,
			model: KIMI,
			reason: "rate_limited",
			attempt: 1,
			total: 2,
			next: { provider: "zai-code", model: GLM, account: null },
		});
		await expect(page.getByTestId("provider-failover")).toContainText(
			"kimi-code · Work refused the request: too many requests",
		);
		rpc.emit("chat", {
			sessionKey: "main",
			state: "quota_wait",
			provider: "kimi-code",
			account: work,
			resetsAt: until,
			nextAttemptAt: until,
			reasons: [],
		});
		await expect(page.getByTestId("quota-wait-status")).toContainText("kimi-code · Work");
		rpc.emit("chat", {
			sessionKey: "main",
			state: "error",
			runId: "run-e",
			error: { type: "auth", title: "Key refused", detail: "401", provider: "kimi-code", account: work },
		});
		await expect(page.getByText("Provider: kimi-code · Work", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("/usage lists the plan limits of each account", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const row = (accountId, accountLabel) => ({
			provider: "kimi-code",
			accountId,
			accountLabel,
			kind: "quota",
			window: "weekly",
			resetsAtMs: Date.now() + 86_400_000,
			reportedAtMs: Date.now(),
			message: "weekly quota used",
		});
		await openChat(page, {
			"usage.cost": {
				currency: "USD",
				totalCost: 0,
				tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				turns: 0,
				unpricedTurns: 0,
				models: [],
				limits: [row("acc_work", "Work"), row("acc_home", "Home")],
			},
		});
		await page.locator("#chatInput").fill("/usage");
		await page.locator("#chatInput").press("Enter");
		await expect(page.getByText("kimi-code · Work", { exact: true })).toBeVisible();
		await expect(page.getByText("kimi-code · Home", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("on a phone the account sits in the composer sheet", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 375, height: 812 });
		const rpc = await openChat(page);
		await expect(chip(page)).toBeHidden();
		const open = page.locator("#chatComposer").getByRole("button", { description: "Message settings", exact: true });
		await open.click();
		const group = page.getByRole("dialog").getByRole("group", { name: "Account", exact: true });
		await expect(group.getByRole("radio")).toHaveCount(3);
		await group.getByRole("radio", { name: "Work", exact: true }).check();
		await expect(group.getByRole("radio", { name: "Work", exact: true })).toBeChecked();
		expect(rpc.params("sessions.patch").at(-1)).toEqual({ key: "main", model: KIMI, accountId: "acc_work" });
		await page.keyboard.press("Escape");
		await expect(open).toContainText("Kimi K3 · Work");
		await patchSession(page, { accountRemovedLabel: "Old account with a long name" });
		await expect(page.getByTestId("account-removed")).toBeVisible();
		await expectNoPageHorizontalOverflow(page, "chat with a deleted account");
		expect(pageErrors).toEqual([]);
	});
});
