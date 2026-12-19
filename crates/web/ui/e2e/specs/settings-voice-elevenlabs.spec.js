const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../mock-rpc");
const { fakeMicrophone, refuseMicrophone } = require("../sound-mocks");

const ELEVENLABS = {
	id: "elevenlabs",
	name: "ElevenLabs",
	type: "tts",
	category: "cloud",
	available: true,
	enabled: true,
	keySource: "config",
	capabilities: {},
	settings: { voiceId: "voice-rachel", model: "eleven_flash_v2_5" },
};
const CATALOG = {
	voices: [
		{ id: "voice-rachel", name: "Rachel" },
		{ id: "voice-antoni", name: "Antoni" },
	],
	models: [
		{ id: "eleven_flash_v2_5", name: "Flash v2.5" },
		{ id: "eleven_multilingual_v2", name: "Multilingual v2" },
	],
};
const speechToText = (id, name) => ({ id, name, type: "stt", category: "cloud", available: true, enabled: true });

/** The voice page with these providers; `catalog` is what ElevenLabs answers. */
async function openVoice(page, { providers, tab, catalog = CATALOG }) {
	const rpc = await mockRpcs(page, {
		"voice.providers.all": { stt: [], tts: [], ...providers },
		"voice.elevenlabs.catalog": catalog,
		"voice.config.save_settings": { ok: true },
	});
	await navigateAndWait(page, "/settings/voice");
	await waitForWsConnected(page);
	await page.getByRole("tab", { name: tab, exact: true }).click();
	return rpc;
}

test.describe("Settings > Voice > ElevenLabs", () => {
	test("picks a voice and a model of the account by their names", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openVoice(page, { providers: { tts: [ELEVENLABS] }, tab: "Text to speech" });
		await page.getByRole("button", { name: "Configure", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Configure ElevenLabs" });
		const voice = dialog.getByRole("combobox", { name: "Voice", exact: true });
		const model = dialog.getByRole("combobox", { name: "Model", exact: true });
		await expect(voice).toHaveText("Rachel");
		await expect(model).toHaveText("Flash v2.5");

		// The whole account is listed, whatever is chosen already.
		await voice.click();
		await expect(page.getByRole("option")).toHaveCount(2);
		await page.getByRole("option", { name: /^Antoni/ }).click();
		await expect(voice).toHaveText("Antoni");
		await model.click();
		await page.getByRole("option", { name: /^Multilingual v2/ }).click();
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(rpc.params("voice.config.save_settings")).toEqual([
			expect.objectContaining({ provider: "elevenlabs", voice: "voice-antoni", model: "eleven_multilingual_v2" }),
		]);
		expect(pageErrors).toEqual([]);
	});

	test("takes in French the ID of a voice that could not be listed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const rpc = await openVoice(page, {
			providers: { tts: [ELEVENLABS] },
			tab: "Synthèse vocale",
			catalog: { __error: "timed out" },
		});
		await page.getByRole("button", { name: "Configurer", exact: true }).click();
		const dialog = page.getByRole("dialog");
		const voice = dialog.getByRole("combobox", { name: "Voix", exact: true });
		await expect(voice).toHaveText("voice-rachel");
		await voice.click();
		const search = page.getByRole("combobox", { name: "Rechercher une voix ou saisir son ID", exact: true });
		await search.fill("voice-shared");
		await page.getByRole("option", { name: "Utiliser « voice-shared »", exact: true }).click();
		await expect(voice).toHaveText("voice-shared");
		await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(rpc.params("voice.config.save_settings")).toEqual([
			expect.objectContaining({ provider: "elevenlabs", voice: "voice-shared" }),
		]);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Settings > Voice > Speech test", () => {
	const row = (page, name) => page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });

	/** Two recognisers, and a microphone: gives back the microphone. */
	async function openRecognisers(page) {
		const microphone = await fakeMicrophone(page);
		await openVoice(page, {
			providers: { stt: [speechToText("whisper", "OpenAI Whisper"), speechToText("groq", "Groq")] },
			tab: "Speech to text",
		});
		return microphone;
	}

	test("says when to speak and what was heard in parts of the row that were there before", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/upload?transcribe=true**", (route) =>
			route.fulfill({ json: { ok: true, transcription: { text: "Hello Antre" } } }),
		);
		await openRecognisers(page);
		const whisper = row(page, "OpenAI Whisper");
		// A status that comes with its text is not read out.
		const regions = whisper.getByRole("status");
		await expect(regions).toHaveText(["", ""]);
		await regions.evaluateAll((elements) => {
			for (const element of elements) element.dataset.before = "true";
		});
		const before = whisper.locator("[data-before]");

		await whisper.getByRole("button", { name: "Test", exact: true }).click();
		await expect(before.first()).toHaveText("Speak now, then click “Stop”.");
		await whisper.getByRole("button", { name: /^Stop/ }).click();
		await expect(before.last()).toHaveText("Transcribed: “Hello Antre”");
		await expect(before.first()).toHaveText("");
		expect(pageErrors).toEqual([]);
	});

	test("says in French, in the row, that there is no microphone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await refuseMicrophone(page, "NotFoundError");
		await openVoice(page, {
			providers: { stt: [speechToText("whisper", "OpenAI Whisper")] },
			tab: "Reconnaissance vocale",
		});
		const whisper = row(page, "OpenAI Whisper");
		await whisper.getByRole("button", { name: "Tester", exact: true }).click();
		await expect(whisper.getByRole("alert")).toHaveText("Aucun micro trouvé. Branchez-en un, puis réessayez.");
		await expect(page.getByTestId("toast")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("closes the microphone when another test starts and when the page is left", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const microphone = await openRecognisers(page);
		const stop = (name) => row(page, name).getByRole("button", { name: /^Stop/ });

		await row(page, "OpenAI Whisper").getByRole("button", { name: "Test", exact: true }).click();
		await expect(stop("OpenAI Whisper")).toBeVisible();
		await row(page, "Groq").getByRole("button", { name: "Test", exact: true }).click();
		await expect(stop("Groq")).toBeVisible();
		await expect(stop("OpenAI Whisper")).toHaveCount(0);
		await expect.poll(microphone.states).toEqual(["ended", "live"]);

		await page.getByRole("link", { name: "User profile", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/profile$/);
		await expect.poll(microphone.states).toEqual(["ended", "ended"]);
		expect(pageErrors).toEqual([]);
	});
});
