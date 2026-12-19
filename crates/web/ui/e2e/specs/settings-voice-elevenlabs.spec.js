const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpc, paramsOf } = require("../mock-rpc");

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
async function openVoice(page, { providers, tab, catalog = { ok: true, payload: CATALOG } }) {
	const calls = await mockRpc(page, {
		"voice.providers.all": () => ({ ok: true, payload: { stt: [], tts: [], ...providers } }),
		"voice.elevenlabs.catalog": () => catalog,
		"voice.config.save_settings": () => ({ ok: true, payload: { ok: true } }),
	});
	await navigateAndWait(page, "/settings/voice");
	await waitForWsConnected(page);
	await page.getByRole("tab", { name: tab, exact: true }).click();
	return calls;
}

test.describe("Settings > Voice > ElevenLabs", () => {
	test("picks a voice and a model of the account by their names", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const calls = await openVoice(page, { providers: { tts: [ELEVENLABS] }, tab: "Text to speech" });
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
		expect(paramsOf(calls, "voice.config.save_settings")).toEqual([
			expect.objectContaining({ provider: "elevenlabs", voice: "voice-antoni", model: "eleven_multilingual_v2" }),
		]);
		expect(pageErrors).toEqual([]);
	});

	test("takes in French the ID of a voice that could not be listed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const calls = await openVoice(page, {
			providers: { tts: [ELEVENLABS] },
			tab: "Synthèse vocale",
			catalog: { ok: false, error: { code: "INTERNAL", message: "timed out" } },
		});
		await page.getByRole("button", { name: "Configurer", exact: true }).click();
		const dialog = page.getByRole("dialog");
		const voice = dialog.getByRole("combobox", { name: "Voix", exact: true });
		await expect(voice).toHaveText("voice-rachel");
		await voice.click();
		const search = page.getByRole("combobox", { name: "Chercher une voix ou saisir son ID", exact: true });
		await search.fill("voice-shared");
		await page.getByRole("option", { name: "Utiliser « voice-shared »", exact: true }).click();
		await expect(voice).toHaveText("voice-shared");
		await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(paramsOf(calls, "voice.config.save_settings")).toEqual([
			expect.objectContaining({ provider: "elevenlabs", voice: "voice-shared" }),
		]);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Settings > Voice > Speech test", () => {
	test("closes the microphone when another test starts and when the page is left", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => {
			window.__microphones = [];
			navigator.mediaDevices.getUserMedia = async () => {
				const { stream } = new AudioContext().createMediaStreamDestination();
				window.__microphones.push(stream.getTracks()[0]);
				return stream;
			};
		});
		const microphones = () => page.evaluate(() => window.__microphones.map((track) => track.readyState));
		await openVoice(page, {
			providers: { stt: [speechToText("whisper", "OpenAI Whisper"), speechToText("groq", "Groq")] },
			tab: "Speech to text",
		});
		const row = (name) => page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
		const stop = (name) => row(name).getByRole("button", { name: /^Stop/ });

		await row("OpenAI Whisper").getByRole("button", { name: "Test", exact: true }).click();
		await expect(stop("OpenAI Whisper")).toBeVisible();
		await row("Groq").getByRole("button", { name: "Test", exact: true }).click();
		await expect(stop("Groq")).toBeVisible();
		await expect(stop("OpenAI Whisper")).toHaveCount(0);
		await expect.poll(microphones).toEqual(["ended", "live"]);

		await page.getByRole("button", { name: "User profile", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/profile$/);
		await expect.poll(microphones).toEqual(["ended", "ended"]);
		expect(pageErrors).toEqual([]);
	});
});
