const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");
const { holdRpc, mockRpcs } = require("../mock-rpc");

const WHISPER = {
	id: "whisper",
	name: "OpenAI Whisper",
	type: "stt",
	category: "cloud",
	available: true,
	enabled: true,
	preferred: true,
	keySource: "env",
	keyPlaceholder: "sk-...",
	keyUrl: "https://platform.openai.com/api-keys",
	keyUrlLabel: "platform.openai.com/api-keys",
	capabilities: {
		baseUrl: true,
		customModel: true,
		modelChoices: ["whisper-1", "gpt-4o-transcribe", "gpt-4o-mini-transcribe"],
		realtimeModelChoices: [
			"gpt-live-transcribe",
			"gpt-realtime-whisper",
			"gpt-4o-transcribe",
			"gpt-4o-mini-transcribe",
		],
	},
	settings: {
		baseUrl: null,
		model: "whisper-1",
	},
	settingsSummary: "whisper-1",
};

const setConnected = (page, connected) =>
	page.evaluate((value) => window.__antre_modules.state.setConnected(value), connected);

async function openVoice(page) {
	const rpc = await mockRpcs(page, {
		"voice.providers.all": { stt: [WHISPER], tts: [] },
		"voice.config.save_settings": { ok: true },
		"voice.provider.toggle": { ok: true },
	});
	await navigateAndWait(page, "/settings/voice");
	return rpc;
}

test.describe("Settings > Voice > OpenAI", () => {
	test("saves OpenAI clip and Realtime transcription models", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openVoice(page);

		const whisperRow = page.getByRole("listitem").filter({ has: page.getByText("OpenAI Whisper", { exact: true }) });
		await expect(whisperRow).toContainText("live through the Realtime API");
		await expect(whisperRow).toContainText("whisper-1");
		await whisperRow.getByRole("button", { name: "Configure", exact: true }).click();

		const modal = page.getByRole("dialog").filter({ has: page.getByText("Configure OpenAI Whisper", { exact: true }) });
		await expect(modal).toBeVisible();
		const realtimeModel = modal.getByLabel("Realtime model (live transcription)", { exact: true });
		await expect(realtimeModel).toHaveAttribute("placeholder", "gpt-live-transcribe (default)");

		await modal.getByLabel("Model", { exact: true }).fill("gpt-4o-mini-transcribe");
		await realtimeModel.fill("gpt-realtime-whisper");
		await modal.getByRole("button", { name: "Save", exact: true }).click();

		await expect.poll(() => rpc.count("voice.config.save_settings")).toBe(1);
		expect(rpc.params("voice.config.save_settings")[0]).toMatchObject({
			provider: "whisper",
			model: "gpt-4o-mini-transcribe",
			realtimeModel: "gpt-realtime-whisper",
		});
		expect(pageErrors).toEqual([]);
	});

	test("keeps what is typed when the connection drops and comes back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openVoice(page);

		const whisperRow = page.getByRole("listitem").filter({ has: page.getByText("OpenAI Whisper", { exact: true }) });
		await whisperRow.getByRole("button", { name: "Configure", exact: true }).click();
		const baseUrl = page.getByRole("dialog").getByLabel("Base URL", { exact: true });
		await baseUrl.fill("http://127.0.0.1:8001/v1");

		const reads = () => rpc.count("voice.providers.all");
		const readsBefore = reads();
		await setConnected(page, false);
		await expect(baseUrl).toHaveValue("http://127.0.0.1:8001/v1");
		await setConnected(page, true);
		await expect.poll(reads).toBeGreaterThan(readsBefore);
		await expect(baseUrl).toHaveValue("http://127.0.0.1:8001/v1");
		expect(pageErrors).toEqual([]);
	});

	test("ignores a list of providers read before the last change", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openVoice(page);

		const whisperRow = page.getByRole("listitem").filter({ has: page.getByText("OpenAI Whisper", { exact: true }) });
		await expect(whisperRow).toContainText("whisper-1");
		const reads = await holdRpc(page, "voice.providers.all");
		const listWith = (model) => ({ stt: [{ ...WHISPER, settingsSummary: model }], tts: [] });

		await whisperRow.getByRole("switch", { name: "OpenAI Whisper" }).click();
		await expect.poll(reads.count).toBe(1);
		await whisperRow.getByRole("button", { name: "Configure", exact: true }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Model", { exact: true }).fill("gpt-4o-transcribe");
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect.poll(reads.count).toBe(2);
		await expect(dialog).toBeVisible();

		await reads.answer(listWith("gpt-4o-transcribe"), 1);
		await expect(dialog).toBeHidden();
		await expect(whisperRow).toContainText("gpt-4o-transcribe");
		await reads.answer(listWith("whisper-1"), 0);
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		await expect(whisperRow).toContainText("gpt-4o-transcribe");
		expect(pageErrors).toEqual([]);
	});
});
