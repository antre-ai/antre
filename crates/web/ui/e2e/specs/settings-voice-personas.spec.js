const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../mock-rpc");
const { mockSound } = require("../sound-mocks");

const ALFRED = {
	persona: {
		id: "alfred",
		label: "Alfred",
		description: "A butler",
		fallback_policy: "preserve-persona",
		prompt: { profile: "A wise British butler", scene: "A quiet library" },
		provider_bindings: [
			{ provider: "openai", voice_id: "cedar", model: "gpt-4o-mini-tts", speed: 0.9 },
			{ provider: "google", voice_id: "en-GB-Neural2-B" },
		],
	},
	isActive: true,
	createdAt: 1,
	updatedAt: 1,
};

const refused = (message) => ({ __error: message });
const SOUND = { audio: "AAAA", mimeType: "audio/mpeg" };

async function openPersonas(page, tab = "Personas") {
	await navigateAndWait(page, "/settings/voice");
	await waitForWsConnected(page);
	await page.getByRole("tab", { name: tab, exact: true }).click();
}

function personaRow(page) {
	return page.getByRole("listitem").filter({ has: page.getByText("Alfred", { exact: true }) });
}

test.describe("Settings > Voice > Personas", () => {
	test("asks before it deletes a persona, and says when the server refuses", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let personas = [ALFRED];
		let broken = true;
		const rpc = await mockRpcs(page, {
			"voice.personas.list": () => ({ personas, active: "alfred" }),
			"voice.personas.delete": () => {
				if (broken) return refused("database is locked");
				personas = [];
				return { ok: true };
			},
		});
		await openPersonas(page);
		const row = personaRow(page);
		await expect(row).toContainText("Voices: OpenAI cedar, Google en-GB-Neural2-B");
		const remove = row.getByRole("button", { name: "Delete", exact: true });
		const question = page.getByRole("alertdialog", { name: "Delete the persona “Alfred”?" });

		await remove.click();
		await expect(question).toContainText("they will go back to the default voice");
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(rpc.params("voice.personas.delete")).toEqual([]);

		await remove.click();
		await question.getByRole("button", { name: "Delete the persona", exact: true }).click();
		await expect(page.getByText("database is locked", { exact: true })).toBeVisible();
		await expect(row).toBeVisible();

		broken = false;
		await remove.click();
		await question.getByRole("button", { name: "Delete the persona", exact: true }).click();
		await expect(row).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("says in French why the test of a persona made no sound", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockSound(page, "NotAllowedError");
		let answer = refused("TTS is not enabled");
		await mockRpcs(page, {
			"voice.personas.list": () => ({ personas: [ALFRED], active: "alfred" }),
			"tts.convert": () => answer,
		});
		await openPersonas(page, "Personas");
		const row = personaRow(page);
		const listen = row.getByRole("button", { name: "Tester", exact: true });
		await listen.click();
		await expect(row.getByRole("alert")).toContainText("TTS is not enabled");

		answer = SOUND;
		await listen.click();
		await expect(row.getByRole("alert")).toContainText("Le navigateur a refusé de lire le son.");
		expect(pageErrors).toEqual([]);
	});

	test("tests a persona with what is typed, and saves only on Save", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockSound(page);
		const rpc = await mockRpcs(page, {
			"voice.personas.list": () => ({ personas: [ALFRED], active: "alfred" }),
			"voice.personas.update": () => ALFRED,
			"tts.convert": () => SOUND,
		});
		await openPersonas(page);
		await personaRow(page).getByRole("button", { name: "Edit", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Edit Alfred" });
		await dialog.getByLabel("Pace", { exact: true }).fill("Slow");
		await dialog.getByRole("button", { name: "Test the voice", exact: true }).click();
		await expect.poll(() => rpc.params("tts.convert").length).toBe(1);
		expect(rpc.params("tts.convert")[0].persona).toMatchObject({
			id: "alfred",
			prompt: { profile: "A wise British butler", pacing: "Slow" },
		});
		await expect(dialog.getByRole("button", { name: "Test the voice", exact: true })).toBeVisible();
		expect(rpc.params("voice.personas.update")).toEqual([]);

		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		// What the dialog does not show is kept.
		expect(rpc.params("voice.personas.update")).toEqual([
			expect.objectContaining({
				id: "alfred",
				prompt: { profile: "A wise British butler", scene: "A quiet library", pacing: "Slow" },
				providerBindings: expect.arrayContaining([
					{ provider: "openai", voice_id: "cedar", model: "gpt-4o-mini-tts", speed: 0.9 },
					{ provider: "google", voice_id: "en-GB-Neural2-B" },
				]),
			}),
		]);
		expect(pageErrors).toEqual([]);
	});

	test("keeps the dialog of a new persona open when it is refused", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, {
			"voice.personas.list": () => ({ personas: [], active: null }),
			"voice.personas.create": () => refused("persona 'alfred' already exists"),
		});
		await openPersonas(page);
		await page.getByRole("button", { name: "Create a persona", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "New persona" });
		const create = dialog.getByRole("button", { name: "Create the persona", exact: true });
		await create.click();
		await expect(dialog.getByText("Enter an ID.", { exact: true })).toBeVisible();
		await expect(dialog.getByText("Enter a display name.", { exact: true })).toBeVisible();

		await dialog.getByLabel("ID", { exact: true }).fill("alfred");
		await dialog.getByLabel("Display name", { exact: true }).fill("Alfred");
		await create.click();
		await expect(dialog.getByRole("alert")).toHaveText("persona 'alfred' already exists");
		await expect(dialog.getByRole("alert")).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});

	test("keeps what is typed when the connection comes back and the list is refused", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let broken = false;
		const rpc = await mockRpcs(page, {
			"voice.personas.list": () => (broken ? refused("database is locked") : { personas: [ALFRED], active: "alfred" }),
		});
		await openPersonas(page);
		await page.getByRole("button", { name: "Create a persona", exact: true }).click();
		const name = page.getByRole("dialog", { name: "New persona" }).getByLabel("Display name", { exact: true });
		await name.fill("Sally");

		broken = true;
		const reads = rpc.params("voice.personas.list").length;
		await page.evaluate(() => window.__antre_modules.state.ws.close());
		await expect.poll(() => rpc.params("voice.personas.list").length).toBeGreaterThan(reads);
		const alert = page.getByRole("alert").filter({ hasText: "Could not load the personas" });
		await expect(alert).toHaveCount(1);
		await expect(name).toHaveValue("Sally");

		await page.keyboard.press("Escape");
		await expect(personaRow(page)).toBeVisible();
		broken = false;
		await alert.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(alert).toHaveCount(0);
		await expect(personaRow(page)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Settings > Voice > Input", () => {
	test("changes the push-to-talk key, and Escape keeps the current one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPersonas(page, "Voice input");
		const key = page.getByRole("tabpanel").getByRole("definition");
		const change = page.getByRole("button", { name: "Change the key", exact: true });
		await expect(key).toHaveText("F13");

		await change.click();
		await page
			.getByRole("button", { name: "Press a key, or Esc to keep the current one", exact: true })
			.press("Escape");
		await expect(change).toBeVisible();
		await expect(key).toHaveText("F13");

		await change.click();
		await page.getByRole("button", { name: "Press a key, or Esc to keep the current one", exact: true }).press("F9");
		await expect(key).toHaveText("F9");
		expect(await page.evaluate(() => localStorage.getItem("antre_ptt_key"))).toBe("F9");
		expect(pageErrors).toEqual([]);
	});
});
