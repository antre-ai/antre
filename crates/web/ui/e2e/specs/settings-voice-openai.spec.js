const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

async function mockVoiceProviders(page) {
	await expect.poll(() => new URL(page.url()).pathname).toBe("/settings/voice");
	await expect(page.getByRole("heading", { name: "Voice", exact: true })).toBeVisible();
	await page.waitForFunction(() => !!document.querySelector('script[type="module"][src*="js/app.js"]'));
	await page.evaluate(async () => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		if (!appScript) throw new Error("app.js script not found");
		const appUrl = new URL(appScript.src, window.location.origin).href;
		const marker = "js/app.js";
		const markerIdx = appUrl.indexOf(marker);
		if (markerIdx < 0) throw new Error("app.js marker not found in script URL");
		const prefix = appUrl.slice(0, markerIdx);
		const state = await import(`${prefix}js/state.js`);
		const wsOpen = typeof WebSocket === "undefined" ? 1 : WebSocket.OPEN;
		window.__voiceSettingsRequests = [];
		window.__voiceConnection = state.setConnected;
		const providers = {
			stt: [
				{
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
				},
			],
			tts: [],
		};
		state.setConnected(false);
		function respond(req) {
			if (req.method === "voice.providers.all") return { ok: true, payload: providers };
			if (req.method === "voice.config.voxtral_requirements") {
				return { ok: true, payload: { os: "macos", arch: "aarch64", compatible: false, reasons: [] } };
			}
			if (req.method === "voice.config.save_settings") {
				providers.stt[0].settingsSummary = req.params.model;
				return { ok: true, payload: { ok: true } };
			}
			if (req.method === "voice.provider.toggle") return { ok: true, payload: { ok: true } };
			if (req.method === "voice.personas.list") return { ok: true, payload: { personas: [] } };
			return {
				ok: false,
				error: { message: `unexpected rpc in voice settings test: ${req.method}` },
			};
		}

		state.setWs({
			readyState: wsOpen,
			send(raw) {
				const req = JSON.parse(raw || "{}");
				const resolver = state.pending[req.id];
				if (!resolver) return;
				window.__voiceSettingsRequests.push({
					method: req.method,
					params: req.params || {},
				});
				const answer = structuredClone(respond(req));
				if (req.method === "voice.providers.all" && window.__heldVoiceProviders) {
					window.__heldVoiceProviders.push(() => resolver(answer));
				} else {
					resolver(answer);
				}
				delete state.pending[req.id];
			},
		});
		// The page must see the connection go before it comes back, or it does not read the providers again.
		await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
		state.setConnected(true);
	});
}

test.describe("Settings > Voice > OpenAI", () => {
	test("saves OpenAI clip and Realtime transcription models", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/voice");
		await waitForWsConnected(page);
		await mockVoiceProviders(page);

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

		await expect
			.poll(() =>
				page.evaluate(
					() => window.__voiceSettingsRequests.find((req) => req.method === "voice.config.save_settings") || null,
				),
			)
			.not.toBeNull();
		const saveRequest = await page.evaluate(() =>
			window.__voiceSettingsRequests.find((req) => req.method === "voice.config.save_settings"),
		);
		expect(saveRequest.params).toMatchObject({
			provider: "whisper",
			model: "gpt-4o-mini-transcribe",
			realtimeModel: "gpt-realtime-whisper",
		});
		expect(pageErrors).toEqual([]);
	});

	test("keeps what is typed when the connection drops and comes back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/voice");
		await waitForWsConnected(page);
		await mockVoiceProviders(page);

		const whisperRow = page.getByRole("listitem").filter({ has: page.getByText("OpenAI Whisper", { exact: true }) });
		await whisperRow.getByRole("button", { name: "Configure", exact: true }).click();
		const baseUrl = page.getByRole("dialog").getByLabel("Base URL", { exact: true });
		await baseUrl.fill("http://127.0.0.1:8001/v1");

		const reads = () =>
			page.evaluate(() => window.__voiceSettingsRequests.filter((req) => req.method === "voice.providers.all").length);
		const readsBefore = await reads();
		await page.evaluate(() => window.__voiceConnection(false));
		await expect(baseUrl).toHaveValue("http://127.0.0.1:8001/v1");
		await page.evaluate(() => window.__voiceConnection(true));
		await expect.poll(reads).toBeGreaterThan(readsBefore);
		await expect(baseUrl).toHaveValue("http://127.0.0.1:8001/v1");
		expect(pageErrors).toEqual([]);
	});

	test("ignores a list of providers read before the last change", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/voice");
		await waitForWsConnected(page);
		await mockVoiceProviders(page);

		const whisperRow = page.getByRole("listitem").filter({ has: page.getByText("OpenAI Whisper", { exact: true }) });
		await expect(whisperRow).toContainText("whisper-1");
		await page.evaluate(() => {
			window.__heldVoiceProviders = [];
		});
		const held = () => page.evaluate(() => window.__heldVoiceProviders.length);

		await whisperRow.getByRole("switch", { name: "OpenAI Whisper" }).click();
		await expect.poll(held).toBe(1);
		await whisperRow.getByRole("button", { name: "Configure", exact: true }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Model", { exact: true }).fill("gpt-4o-transcribe");
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect.poll(held).toBe(2);
		await expect(dialog).toBeVisible();

		await page.evaluate(() => window.__heldVoiceProviders[1]());
		await expect(dialog).toBeHidden();
		await expect(whisperRow).toContainText("gpt-4o-transcribe");
		await page.evaluate(() => window.__heldVoiceProviders[0]());
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		await expect(whisperRow).toContainText("gpt-4o-transcribe");
		expect(pageErrors).toEqual([]);
	});
});
