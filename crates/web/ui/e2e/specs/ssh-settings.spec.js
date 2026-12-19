const { test, expect } = require("@playwright/test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

/** Lists longer than the window, so that a message anywhere but beside its button is out of view. */
const LONG_LISTS = {
	keys: [1, 2, 3, 4, 5, 6].map((id) => ({
		id,
		name: `host-${id}`,
		fingerprint: "256 SHA256:abc",
		public_key: `ssh-ed25519 AAAA host-${id}`,
		target_count: 0,
	})),
	targets: [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({
		id,
		label: `box-${id}`,
		target: `deploy@box-${id}.example`,
		auth_mode: "system",
		known_host: "box ssh-ed25519 AAAA",
	})),
};

/** Answers the lists from `lists`, and every change with `refusal` until it is set to null. */
async function mockSsh(page, lists = LONG_LISTS) {
	const server = { ...lists, refusal: "the server refused" };
	await page.route("**/api/ssh", (route) => route.fulfill({ json: { keys: server.keys, targets: server.targets } }));
	await page.route("**/api/ssh/**", (route, request) => {
		if (server.refusal) return route.fulfill({ status: 400, json: { error: server.refusal } });
		const [, list, id] = request.url().match(/ssh\/(keys|targets)\/(\d+)$/) ?? [];
		if (request.method() === "DELETE") server[list] = server[list].filter((entry) => entry.id !== Number(id));
		return route.fulfill({ json: { ok: true, known_host: "box ssh-ed25519 BBBB", host: "box", port: 22 } });
	});
	return server;
}

test.describe("SSH settings", () => {
	test("can generate a deploy key and add a managed SSH target", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/ssh");
		const entry = page.getByRole("link", { name: "SSH", exact: true });
		await expect(entry).toHaveText("SSH");
		await expect(entry.locator('[aria-hidden="true"]')).toHaveCount(1);

		const suffix = Date.now().toString().slice(-6);
		const keyName = `e2e-key-${suffix}`;
		const targetLabel = `e2e-target-${suffix}`;

		await page.getByPlaceholder("production-box").fill(keyName);
		await page.getByRole("button", { name: "Generate the key", exact: true }).click();

		const keyRow = page.getByRole("listitem").filter({ hasText: keyName });
		await expect(keyRow).toBeVisible({ timeout: 15_000 });
		await expect(keyRow.getByRole("button", { name: "Copy the public key", exact: true })).toBeVisible();
		const publicKey = await keyRow.getByRole("group", { name: `Public key of ${keyName}`, exact: true }).textContent();
		expect(publicKey).toContain("ssh-ed25519 ");

		// Switch to Targets tab to add a target
		await page.getByRole("tab", { name: /Targets/ }).click();
		await page.getByPlaceholder("prod-box").fill(targetLabel);
		await page.getByPlaceholder("deploy@example.com").fill("deploy@example.com");
		await page.getByLabel("Authentication", { exact: true }).selectOption("managed");
		await page.getByLabel("Host key (optional)", { exact: true }).fill(`prod.example.com ${publicKey.trim()}`);
		await page.getByLabel("Key", { exact: true }).selectOption({ label: keyName });
		await page.getByRole("button", { name: "Add the target", exact: true }).click();

		const targetCard = page.getByRole("listitem").filter({ hasText: targetLabel });
		await expect(targetCard).toBeVisible({ timeout: 15_000 });
		await expect(targetCard.getByText("Key managed by Antre", { exact: true })).toBeVisible();
		await expect(targetCard.getByText("Host pinned", { exact: true })).toBeVisible();

		await targetCard.getByRole("button", { name: `Actions for ${targetLabel}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Unpin the host", exact: true }).click();
		await expect(targetCard.getByText("Host not pinned", { exact: true })).toBeVisible({
			timeout: 15_000,
		});

		await targetCard.getByRole("button", { name: `Actions for ${targetLabel}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		const targetQuestion = page.getByRole("alertdialog", { name: `Delete the target “${targetLabel}”?`, exact: true });
		await targetQuestion.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(targetCard).toBeVisible();
		await targetCard.getByRole("button", { name: `Actions for ${targetLabel}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		await targetQuestion.getByRole("button", { name: "Delete the target", exact: true }).click();
		await expect(targetCard).toHaveCount(0);

		await page.getByRole("tab", { name: /^Keys/ }).click();
		await keyRow.getByRole("button", { name: "Delete", exact: true }).click();
		const keyQuestion = page.getByRole("alertdialog", { name: `Delete the key “${keyName}”?`, exact: true });
		await expect(keyQuestion).toContainText("cannot be recovered");
		await keyQuestion.getByRole("button", { name: "Delete the key", exact: true }).click();
		await expect(keyRow).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("a key that a target uses cannot be deleted, and says why", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let deletions = 0;
		await page.route("**/api/ssh", (route) =>
			route.fulfill({
				json: {
					keys: [
						{
							id: 7,
							name: "paris",
							fingerprint: "256 SHA256:abc",
							public_key: "ssh-ed25519 AAAA paris",
							target_count: 1,
						},
					],
					targets: [{ id: 9, label: "Paris", target: "deploy@paris.example", auth_mode: "managed", key_name: "paris" }],
				},
			}),
		);
		await page.route("**/api/ssh/keys/7", (route) => {
			deletions += 1;
			return route.fulfill({ json: { ok: true } });
		});

		await navigateAndWait(page, "/settings/ssh");
		const remove = page.getByRole("listitem").getByRole("button", { name: "Delete", exact: true });
		await expect(remove).toBeDisabled();
		await remove.focus();
		await page.keyboard.press("Enter");
		await expect(remove).toHaveAccessibleDescription("A target uses this key. Delete the target first.");
		expect(deletions).toBe(0);
		expect(pageErrors).toEqual([]);
	});

	test("a refusal and a failed test say why, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await page.route("**/api/ssh", (route) =>
			route.fulfill({
				json: { keys: [], targets: [{ id: 9, label: "Paris", target: "deploy@paris.example", auth_mode: "system" }] },
			}),
		);
		await page.route("**/api/ssh/keys/generate", (route) =>
			route.fulfill({
				status: 400,
				json: { code: "SSH_KEY_INVALID", error: "a key named paris already exists" },
			}),
		);
		await page.route("**/api/ssh/targets/9/test", (route) =>
			route.fulfill({ json: { ok: true, reachable: false, stderr: "connect: no route to host" } }),
		);

		await navigateAndWait(page, "/settings/ssh");
		await page.getByPlaceholder("production-box").fill("paris");
		await page.getByRole("button", { name: "Générer la clé", exact: true }).click();
		await expect(page.getByRole("alert")).toHaveText("Échec de l’action SSH a key named paris already exists");
		await expect(page.getByRole("alert")).toBeInViewport();

		await page.getByRole("tab", { name: /Cibles/ }).click();
		await page.getByRole("button", { name: "Tester", exact: true }).click();
		const target = page.getByRole("listitem").filter({ hasText: "Paris" });
		await expect(target.getByText("Ne répond pas", { exact: true })).toBeVisible();
		await expect(target.getByText("connect: no route to host", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("each key form says its own outcome beside its button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSsh(page);
		await navigateAndWait(page, "/settings/ssh");
		const importForm = page.locator("form").filter({ has: page.getByLabel("Private key", { exact: true }) });
		const submit = importForm.getByRole("button", { name: "Import the key", exact: true });

		await submit.click();
		const name = importForm.getByLabel("Name of the key", { exact: true });
		await expect(name).toBeFocused();
		await expect(name).toHaveAccessibleDescription("Enter a name.");
		await name.fill("paris");
		await expect(name).not.toHaveAttribute("aria-invalid", "true");
		await submit.click();
		await expect(importForm.getByLabel("Private key", { exact: true })).toBeFocused();

		await importForm.getByLabel("Private key", { exact: true }).fill("not a key");
		await submit.click();
		await expect(importForm.getByRole("alert")).toHaveText("Could not save the server refused");
		await expect(importForm.getByRole("alert")).toBeInViewport();
		await expect(page.getByRole("alert")).toHaveCount(1);

		server.refusal = null;
		await submit.click();
		await expect(importForm.getByText("Key imported", { exact: true })).toBeInViewport();
		await expect(name).toHaveValue("");
		expect(pageErrors).toEqual([]);
	});

	test("the target form says what is missing, what is refused and what is scanned in view", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSsh(page);
		await navigateAndWait(page, "/settings/ssh");
		await page.getByRole("tab", { name: /Targets/ }).click();
		const form = page.locator("form").filter({ has: page.getByLabel("Host", { exact: true }) });
		const host = form.getByLabel("Host", { exact: true });

		await form.getByRole("button", { name: "Read the host key", exact: true }).click();
		await expect(host).toBeFocused();
		await expect(host).toHaveAccessibleDescription("Enter the host first.");
		await host.fill("deploy@box");
		await form.getByRole("button", { name: "Read the host key", exact: true }).click();
		await expect(form.getByRole("alert")).toHaveText("Could not read the host key the server refused");
		await expect(form.getByRole("alert")).toBeInViewport();

		await form.getByRole("button", { name: "Add the target", exact: true }).click();
		await expect(form.getByLabel("Name", { exact: true })).toBeFocused();
		await form.getByLabel("Name", { exact: true }).fill("box");
		await form.getByRole("button", { name: "Add the target", exact: true }).click();
		await expect(form.getByRole("alert")).toHaveText("Could not save the server refused");
		await expect(form.getByRole("alert")).toBeInViewport();

		server.refusal = null;
		await form.getByRole("button", { name: "Read the host key", exact: true }).click();
		await expect(form.getByText("box:22: host key read", { exact: true })).toBeInViewport();
		await form.getByRole("button", { name: "Add the target", exact: true }).click();
		await expect(form.getByText("Target added", { exact: true })).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});

	test("a refused change is said in the row, and a deletion leaves the focus on the next one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSsh(page);
		await navigateAndWait(page, "/settings/ssh");
		const row = page.getByRole("listitem").filter({ hasText: "SHA256" }).filter({ hasText: "host-6" });
		const remove = async () => {
			await row.getByRole("button", { name: "Delete", exact: true }).click();
			await page.getByRole("alertdialog").getByRole("button", { name: "Delete the key", exact: true }).click();
		};

		await remove();
		await expect(row.getByRole("alert")).toContainText("the server refused");
		await expect(row.getByRole("alert")).toBeInViewport();
		server.refusal = null;
		await remove();
		await expect(row).toHaveCount(0);
		const next = page.getByRole("listitem").filter({ hasText: "host-5" });
		await expect(next.getByRole("button", { name: "Copy the public key", exact: true })).toBeFocused();

		await page.getByRole("tab", { name: /Targets/ }).click();
		server.refusal = "no route to host";
		const target = page.getByRole("listitem").filter({ hasText: "box-8" });
		await target.getByRole("button", { name: "Actions for box-8", exact: true }).click();
		await page.getByRole("menuitem", { name: "Pin the host again", exact: true }).click();
		await expect(target.getByRole("alert")).toContainText("no route to host");
		await expect(target.getByRole("alert")).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});

	test("keys that cannot be read are not said to be missing", async ({ page }) => {
		let broken = true;
		await page.route("**/api/ssh", (route) =>
			broken
				? route.fulfill({ status: 500, json: { error: "database is locked" } })
				: route.fulfill({ json: LONG_LISTS }),
		);
		await navigateAndWait(page, "/settings/ssh");
		const failure = page.getByRole("alert");
		await expect(failure).toContainText("database is locked");
		await expect(page.getByText(/^No .* yet/)).toHaveCount(0);

		broken = false;
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(page.getByRole("listitem").filter({ hasText: "host-1" })).toBeVisible();
		await expect(failure).toHaveCount(0);
	});

	test("what is typed in a form survives a look at the other tab", async ({ page }) => {
		await navigateAndWait(page, "/settings/ssh");
		await page.getByLabel("Private key", { exact: true }).fill("half a key");
		await page.getByRole("tab", { name: /Targets/ }).click();
		await page.getByRole("tab", { name: /^Keys/ }).click();
		await expect(page.getByLabel("Private key", { exact: true })).toHaveValue("half a key");
	});
});
