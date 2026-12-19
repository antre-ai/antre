const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../mock-rpc");

const GEMINI = {
	id: "gemini",
	name: "Google Gemini",
	type: "stt",
	category: "cloud",
	available: true,
	enabled: true,
	preferred: true,
	keySource: "env",
	keyUrl: "https://aistudio.google.com/apikey",
	keyUrlLabel: "aistudio.google.com",
	capabilities: {
		customModel: true,
		modelChoices: ["gemini-3.5-transcribe"],
		realtimeModelChoices: ["gemini-3.5-transcribe-live"],
	},
	settings: {
		model: null,
		realtimeModel: null,
	},
	settingsSummary: null,
};

async function openVoice(page) {
	const rpc = await mockRpcs(page, {
		"voice.providers.all": { stt: [GEMINI], tts: [] },
		"voice.config.save_settings": { ok: true },
	});
	await navigateAndWait(page, "/settings/voice");
	return rpc;
}

test.describe("Settings > Voice > Gemini", () => {
	test("saves the Gemini live transcription model", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openVoice(page);

		const geminiRow = page.getByRole("listitem").filter({ has: page.getByText("Google Gemini", { exact: true }) });
		await expect(geminiRow).toContainText("live through the Live API");
		await geminiRow.getByRole("button", { name: "Configure", exact: true }).click();

		const modal = page.getByRole("dialog").filter({ has: page.getByText("Configure Google Gemini", { exact: true }) });
		await expect(modal).toBeVisible();
		await expect(modal).toContainText("It takes a Google AI Studio key, the same as the Gemini models.");
		const realtimeModel = modal.getByLabel("Realtime model (live transcription)", { exact: true });
		await expect(realtimeModel).toHaveAttribute("placeholder", "gemini-3.5-transcribe-live (default)");
		await realtimeModel.fill("gemini-3.5-transcribe-live");
		await modal.getByRole("button", { name: "Save", exact: true }).click();

		await expect.poll(() => rpc.count("voice.config.save_settings")).toBe(1);
		expect(rpc.params("voice.config.save_settings")[0]).toMatchObject({
			provider: "gemini",
			realtimeModel: "gemini-3.5-transcribe-live",
		});
		expect(pageErrors).toEqual([]);
	});

	test("shows provider text from the UI locale, not from the gateway", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await openVoice(page);

		const geminiRow = page.getByRole("listitem").filter({ has: page.getByText("Google Gemini", { exact: true }) });
		await expect(geminiRow).toContainText("Le modèle de transcription de Gemini");
		expect(pageErrors).toEqual([]);
	});
});
