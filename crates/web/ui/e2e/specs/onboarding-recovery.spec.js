// What the wizard says, and what it keeps, when something is missing, refused or lost.

const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");
const {
	advanceVisibleOnboardingStep,
	clickFirstVisibleButton,
	isVisible,
	moveToChannelStep,
	moveToLlmStep,
	moveToRemoteAccessStep,
	moveToVoiceStep,
	onboardingCard,
	providerRow,
} = require("../onboarding-steps");
const { fakeMicrophone, mockSound, refuseMicrophone } = require("../sound-mocks");

const CHANNELS = ["telegram", "whatsapp", "msteams", "discord", "slack", "matrix", "nostr", "signal"];

/** Every channel, when the server offers some only. */
async function offerEveryChannel(page) {
	await page.addInitScript((channels) => {
		let gon;
		Object.defineProperty(window, "__ANTRE__", {
			get: () => gon,
			set: (value) => {
				gon = { ...value, channels_offered: channels };
			},
		});
	}, CHANNELS);
}

async function advanceUntil(heading, advance) {
	await expect
		.poll(
			async () => {
				if (await isVisible(heading)) return true;
				await advance();
				return false;
			},
			{ timeout: 45_000, intervals: [500] },
		)
		.toBe(true);
}

/** The wizard in French, at the step of this title. */
async function openStepInFrench(page, title) {
	await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
	await page.goto("/onboarding");
	await advanceUntil(page.getByRole("heading", { name: title, exact: true }), () =>
		clickFirstVisibleButton(page, { name: /^(Plus tard|Continuer)$/ }),
	);
}

async function openSkillsStep(page) {
	await page.goto("/onboarding");
	expect(await moveToLlmStep(page)).toBeTruthy();
	await advanceUntil(page.getByRole("heading", { name: "Built-in skills", exact: true }), () =>
		advanceVisibleOnboardingStep(page),
	);
}

async function openChannel(page, name) {
	await page.goto("/onboarding");
	expect(await moveToChannelStep(page)).toBe(true);
	await page.getByRole("button", { name, exact: true }).click();
}

/** The security step, as a remote browser sees it. `complete` says that somebody has done the setup. */
async function mockSecurityStep(page, refusal) {
	const state = { complete: false };
	await page.route("**/api/auth/status", (route) =>
		route.fulfill({
			json: {
				authenticated: false,
				setup_required: !state.complete,
				setup_complete: state.complete,
				setup_code_required: !state.complete,
			},
		}),
	);
	await page.route("**/api/auth/setup", (route) => route.fulfill(refusal));
	return state;
}

async function sendSetup(page, { method, code, password, confirm, submit }) {
	await page.getByRole("radio", { name: method }).click();
	await page.getByRole("textbox", { name: code }).fill("000000");
	await page.getByRole("textbox", { name: password }).fill("a-long-password");
	await page.getByRole("textbox", { name: confirm }).fill("a-long-password");
	await page.getByRole("button", { name: submit, exact: true }).click();
}

const ENGLISH_SETUP = {
	method: /^Password/,
	code: /^Setup code/,
	password: /^Password/,
	confirm: /^Confirm password/,
	submit: "Set the password",
};

const VOICE = { category: "cloud", available: true, enabled: true };
const RECOGNISERS = [
	{ ...VOICE, id: "whisper", name: "OpenAI Whisper", type: "stt" },
	{ ...VOICE, id: "groq", name: "Groq", type: "stt" },
];

test.describe("Onboarding, when something goes wrong", () => {
	test.describe.configure({ mode: "serial" });

	let pageErrors;
	test.beforeEach(({ page }) => {
		pageErrors = watchPageErrors(page);
	});
	test.afterEach(() => {
		expect(pageErrors).toEqual([]);
	});

	test("a refused setup code is said beside its field", async ({ page }) => {
		await mockSecurityStep(page, { status: 403, body: "invalid or missing setup code" });
		await page.goto("/onboarding");
		await sendSetup(page, ENGLISH_SETUP);

		const code = page.getByRole("textbox", { name: /^Setup code/ });
		await expect(code).toHaveAccessibleDescription(
			"This setup code is wrong. Copy it from the terminal where Antre runs.",
		);
		await expect(code).toHaveAttribute("aria-invalid", "true");
		await expect(code).toBeFocused();
		await expect(page.getByText("invalid or missing setup code")).toHaveCount(0);
		await code.fill("123456");
		await expect(code).not.toHaveAttribute("aria-invalid");
	});

	test("an expired setup code says in French how to get another", async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockSecurityStep(page, { status: 410, body: "setup code has expired" });
		await page.goto("/onboarding");
		await sendSetup(page, {
			method: /^Mot de passe/,
			code: /^Code de configuration/,
			password: /^Mot de passe/,
			confirm: /^Confirmer le mot de passe/,
			submit: "Définir le mot de passe",
		});
		const code = page.getByRole("textbox", { name: /^Code de configuration/ });
		await expect(code).toHaveAccessibleDescription(
			"Ce code de configuration a expiré. Redémarrez Antre pour en obtenir un nouveau.",
		);
		await expect(code).toBeFocused();
	});

	test("too many setup codes are said in words", async ({ page }) => {
		await mockSecurityStep(page, {
			status: 429,
			json: { code: "LOGIN_BLOCKED", error: "too many failed attempts", retry_after_seconds: 60 },
		});
		await page.goto("/onboarding");
		await sendSetup(page, ENGLISH_SETUP);
		await expect(page.getByRole("alert")).toHaveText("Too many attempts. Try again in a few minutes.");
	});

	test("a setup that somebody else has finished leads to the sign-in page", async ({ page }) => {
		const state = await mockSecurityStep(page, { status: 403, body: "setup already completed" });
		await page.goto("/onboarding");
		await expect(page.getByRole("textbox", { name: /^Setup code/ })).toBeVisible();
		state.complete = true;
		await sendSetup(page, ENGLISH_SETUP);
		await expect(page.getByText("Authentication is already set up.", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Log in", exact: true }).click();
		await expect.poll(() => new URL(page.url()).pathname).toBe("/login");
	});

	test("the focus goes back to Retry when the server still does not answer", async ({ page }) => {
		let tries = 0;
		await page.route("**/api/auth/status", (route) => {
			tries += 1;
			return route.fulfill({ status: 500, body: "broken" });
		});
		await page.goto("/onboarding");
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await expect(retry).toBeVisible();
		await expect(retry).not.toBeFocused();
		await retry.press("Enter");
		await expect.poll(() => tries).toBe(2);
		await expect(retry).toBeFocused();
	});

	test("a provider's form gives the focus back to the button that opened it", async ({ page }) => {
		const provider = { authType: "api-key", configured: false };
		await mockRpcs(page, {
			"providers.available": [
				{ ...provider, name: "openai", displayName: "OpenAI" },
				{ ...provider, name: "venice", displayName: "Venice" },
			],
		});
		await page.goto("/onboarding");
		expect(await moveToLlmStep(page)).toBeTruthy();

		const row = providerRow(page, "OpenAI");
		const configure = row.getByRole("button", { name: "Configure", exact: true });
		await configure.click();
		await expect(row.getByLabel("API key", { exact: true })).toBeFocused();
		await row.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(configure).toBeFocused();
	});

	test("a saved provider keeps the focus when it joins the recommended ones", async ({ page }) => {
		const model = { id: "venice::model-1", provider: "venice", displayName: "Model 1" };
		let configured = false;
		await mockRpcs(page, {
			"models.list": [model],
			"providers.available": () => [
				{ name: "openai", displayName: "OpenAI", authType: "api-key", configured: false },
				{ name: "mistral", displayName: "Mistral", authType: "api-key", configured },
			],
			"providers.validate_key": { valid: true, models: [{ ...model, provider: "mistral" }] },
			"providers.save_key": () => {
				configured = true;
				return {};
			},
			"providers.save_models": {},
			"models.test": {},
		});
		await page.goto("/onboarding");
		expect(await moveToLlmStep(page)).toBeTruthy();
		await page.getByRole("button", { name: /^Other providers/ }).click();
		const row = providerRow(page, "Mistral");
		await row.getByRole("button", { name: "Configure", exact: true }).click();
		await row.getByLabel("API key", { exact: true }).fill("a-key");
		await row.getByRole("button", { name: "Save", exact: true }).click();
		await expect(row).toBeFocused();
		await row.getByRole("checkbox", { name: /^Model 1/ }).click();
		await row.getByRole("button", { name: "Save", exact: true }).click();

		const recommended = page.getByRole("list", { name: "Recommended", exact: true });
		await expect(
			recommended.getByRole("listitem").filter({ hasText: "Mistral" }).getByRole("button", { name: "Choose a model" }),
		).toBeFocused();
	});

	test("the memory of a local model is said in French", async ({ page }) => {
		await mockRpcs(page, {
			"providers.available": [{ name: "local-llm", displayName: "Local LLM", authType: "local", configured: false }],
			"providers.local.system_info": {
				totalRamGb: 8,
				memoryTier: "small (8GB)",
				hasGpu: false,
				availableBackends: [],
				recommendedBackend: "GGUF",
			},
			"providers.local.models": {
				recommended: [{ id: "tiny", displayName: "Tiny", minRamGb: 4, contextWindow: 8192, backend: "GGUF" }],
			},
		});
		await openStepInFrench(page, "Ajoutez un modèle");
		const row = onboardingCard(page).getByRole("listitem").filter({ hasText: "Local" }).last();
		await row.getByRole("button", { name: "Configurer", exact: true }).click();
		await expect(page.getByText("Adapté aux petits modèles", { exact: true })).toBeVisible();
		await expect(page.getByText("4 Go", { exact: true })).toBeVisible();
	});

	test("leaving the voice step closes the microphone", async ({ page }) => {
		const microphone = await fakeMicrophone(page);
		const uploads = [];
		await page.route("**/upload**", (route) => {
			uploads.push(route.request().url());
			return route.fulfill({ json: { ok: true } });
		});
		await mockRpcs(page, { "voice.providers.all": { stt: RECOGNISERS, tts: [] } });
		await page.goto("/onboarding");
		expect(await moveToVoiceStep(page)).toBe(true);

		const whisper = providerRow(page, "OpenAI Whisper");
		// The regions are there before their text, or no screen reader reads it.
		await expect(whisper.getByRole("status")).toHaveText(["", ""]);
		await whisper.getByRole("status").evaluateAll((regions) => {
			for (const region of regions) region.dataset.before = "true";
		});
		await whisper.getByRole("button", { name: "Test", exact: true }).click();
		await expect(whisper.locator("[data-before]").first()).toHaveText("Speak now, then click “Stop”.");
		expect(await microphone.states()).toEqual(["live"]);
		await page.getByRole("button", { name: "Continue", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Voice (optional)", exact: true })).toHaveCount(0);
		await expect.poll(microphone.states).toEqual(["ended"]);
		expect(uploads).toEqual([]);
	});

	test("one voice is tested at a time", async ({ page }) => {
		await fakeMicrophone(page);
		await mockRpcs(page, { "voice.providers.all": { stt: RECOGNISERS, tts: [] } });
		await page.goto("/onboarding");
		expect(await moveToVoiceStep(page)).toBe(true);

		const other = providerRow(page, "Groq").getByRole("button", { name: "Test", exact: true });
		await expect(other).toBeEnabled();
		await providerRow(page, "OpenAI Whisper").getByRole("button", { name: "Test", exact: true }).click();
		await expect(page.getByText("Speak now, then click “Stop”.", { exact: true })).toBeVisible();
		await expect(other).toBeDisabled();
	});

	for (const { reason, advice } of [
		{ reason: "NotFoundError", advice: "No microphone found. Connect one, then try again." },
		{
			reason: "NotAllowedError",
			advice: "The browser refused the microphone. Allow it for this page, then try again.",
		},
	]) {
		test(`a microphone that cannot be opened says what to do in its row, ${reason}`, async ({ page }) => {
			await refuseMicrophone(page, reason);
			await mockRpcs(page, { "voice.providers.all": { stt: RECOGNISERS, tts: [] } });
			await page.goto("/onboarding");
			expect(await moveToVoiceStep(page)).toBe(true);

			const whisper = providerRow(page, "OpenAI Whisper");
			const test = whisper.getByRole("button", { name: "Test", exact: true });
			await test.click();
			await expect(whisper.getByRole("alert")).toHaveText(advice);
			await expect(page.getByTestId("toast")).toHaveCount(0);
			await expect(test).toBeEnabled();
		});
	}

	test("a voice that works is announced, and its form gives the focus back", async ({ page }) => {
		await mockSound(page);
		await mockRpcs(page, {
			"voice.providers.all": { stt: [], tts: [{ ...VOICE, id: "openai", name: "OpenAI voice", type: "tts" }] },
			"tts.generate_phrase": { phrase: "Hello" },
			"tts.convert": { audio: "AAAA", mimeType: "audio/mpeg" },
		});
		await page.goto("/onboarding");
		expect(await moveToVoiceStep(page)).toBe(true);
		const row = providerRow(page, "OpenAI voice");
		const configure = row.getByRole("button", { name: "Configure", exact: true });
		await configure.click();
		await row.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(configure).toBeFocused();

		// The region is there before its text, or no screen reader reads it.
		const status = row.getByRole("status");
		await expect(status).toHaveText("");
		await status.evaluate((region) => {
			region.dataset.before = "true";
		});
		await row.getByRole("button", { name: "Test", exact: true }).click();
		const announced = row.locator("[data-before]");
		await expect(announced).toHaveText("It works: you should hear the voice.");
	});

	test("a category that cannot be changed is named", async ({ page }) => {
		const category = { count: 3, enabled: true };
		await mockRpcs(page, {
			"skills.bundled.categories": {
				categories: [
					{ ...category, name: "productivity" },
					{ ...category, name: "media" },
				],
				total_skills: 6,
			},
			"skills.bundled.toggle_category": ({ category: name }) => (name === "media" ? { __error: "locked" } : {}),
		});
		await openSkillsStep(page);
		await page.getByRole("button", { name: "Disable all", exact: true }).click();
		await expect(page.getByRole("alert")).toHaveText(/^Could not change Media: ?locked$/);
		await expect(page.getByRole("checkbox", { name: /^Media/ })).toBeChecked();
		await expect(page.getByRole("checkbox", { name: /^Productivity/ })).not.toBeChecked();
	});

	test("Install asks for the repository it misses", async ({ page }) => {
		const rpc = await mockRpcs(page, { "skills.install": {} });
		await openSkillsStep(page);
		await page.getByRole("tab", { name: "Repositories", exact: true }).click();
		const repository = page.getByLabel("Install from a repository", { exact: true });
		await page.getByRole("button", { name: "Install", exact: true }).first().click();
		await expect(repository).toHaveAccessibleDescription("Enter owner/repo, or the full URL of the repository.");
		await expect(repository).toHaveAttribute("aria-invalid", "true");
		await expect(repository).toBeFocused();
		expect(rpc.params("skills.install")).toEqual([]);
		await repository.fill("owner/repo");
		await expect(repository).not.toHaveAttribute("aria-invalid");
	});

	test("a tunnel that is refused stays as it was", async ({ page }) => {
		let answer = { status: 500, json: { error: "The tunnel did not start" } };
		await page.route("**/api/ngrok/status", (route) =>
			route.fulfill({ json: { enabled: false, authtoken_source: "config" } }),
		);
		await page.route("**/api/ngrok/config", (route) => route.fulfill(answer));
		await page.goto("/onboarding");
		expect(await moveToRemoteAccessStep(page)).toBeTruthy();
		await page.getByRole("tab", { name: /ngrok/ }).click();
		await page.getByRole("button", { name: "Enable ngrok", exact: true }).click();
		await expect(page.getByRole("alert")).toHaveText("The tunnel did not start");
		await expect(page.getByText("ngrok is disabled.", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Enable ngrok", exact: true })).toBeVisible();

		// Saved, but not started: the answer carries the state along with the error.
		answer = {
			status: 500,
			json: { error: "Saved, not applied", status: { enabled: true, authtoken_source: "config" } },
		};
		await page.getByRole("button", { name: "Enable ngrok", exact: true }).click();
		await expect(page.getByRole("alert")).toHaveText("Saved, not applied");
		await expect(page.getByText("ngrok is enabled.", { exact: true })).toBeVisible();
	});

	test("a tool that this version does not include is said so, without a word about compiling", async ({ page }) => {
		const tools = { tailscale: "Tailscale", ngrok: "ngrok", netbird: "NetBird", "cloudflare-tunnel": "Cloudflare" };
		for (const path of Object.keys(tools)) {
			await page.route(`**/api/${path}/status`, (route) => route.fulfill({ status: 404, body: "" }));
		}
		await openStepInFrench(page, "Accès à distance");
		for (const name of Object.values(tools)) {
			await page.getByRole("tab", { name: new RegExp(name) }).click();
			await expect(page.getByRole("alert")).toHaveText(new RegExp(`^Cette version d’Antre n’inclut pas ${name}`));
		}
	});

	test("a tool whose state cannot be read says why in French, and is asked again", async ({ page }) => {
		let up = false;
		await page.route("**/api/tailscale/status", (route) =>
			up
				? route.fulfill({ json: { installed: true, mode: "off", tailscale_up: true } })
				: route.fulfill({ status: 500, json: { error: "the disk is full" } }),
		);
		await openStepInFrench(page, "Accès à distance");
		const failure = page.getByRole("alert").filter({ hasText: "Impossible de lire l’état de Tailscale" });
		await expect(failure).toContainText("the disk is full");
		const enable = page.getByRole("button", { name: "Activer Funnel", exact: true });
		await expect(enable).toBeDisabled();

		up = true;
		await failure.getByRole("button", { name: "Réessayer", exact: true }).click();
		await expect(failure).toHaveCount(0);
		await expect(enable).toBeEnabled();
	});

	test("a tunnel without a token asks for it in French", async ({ page }) => {
		const configs = [];
		for (const connector of ["ngrok", "cloudflare-tunnel"]) {
			await page.route(`**/api/${connector}/status`, (route) => route.fulfill({ json: { enabled: false } }));
			await page.route(`**/api/${connector}/config`, (route) => {
				configs.push(connector);
				return route.fulfill({ json: { ok: true, status: { enabled: true } } });
			});
		}
		await openStepInFrench(page, "Accès à distance");
		await page.getByRole("tab", { name: /ngrok/ }).click();
		await page.getByRole("button", { name: "Activer ngrok", exact: true }).click();
		const authtoken = page.getByLabel("Jeton d’authentification", { exact: true });
		await expect(authtoken).toHaveAccessibleDescription(/^Collez d’abord le jeton d’authentification\./);
		await expect(authtoken).toBeFocused();

		await page.getByRole("tab", { name: /Cloudflare/ }).click();
		await page.getByRole("button", { name: "Activer Cloudflare", exact: true }).click();
		const token = page.getByLabel("Jeton du tunnel", { exact: true });
		await expect(token).toHaveAccessibleDescription("Collez d’abord le jeton du tunnel.");
		await expect(token).toBeFocused();
		expect(configs).toEqual([]);
	});

	for (const { channel, connect, fields } of [
		{
			channel: "Microsoft Teams",
			connect: "Connect Microsoft Teams",
			fields: {
				"App ID (Bot ID from Azure)": "Enter the App ID first.",
				"App Password (client secret from Azure)": "Enter the App Password.",
			},
		},
		{
			channel: "Slack",
			connect: "Connect Slack",
			fields: {
				"Account ID": "Enter an account ID.",
				"Bot token (xoxb-…)": "Enter the bot token.",
				"App token (xapp-…)": "Enter the app token, which Socket Mode needs.",
			},
		},
		{
			channel: "Matrix",
			connect: "Connect Matrix",
			fields: {
				"Matrix user ID": "Enter the Matrix user ID to log in with a password.",
				Password: "Enter the password.",
			},
		},
		{
			channel: "Discord",
			connect: "Connect the bot",
			fields: { "Account ID": "Enter an account ID.", "Bot token": "Enter the bot token." },
		},
		{
			channel: "Nostr",
			connect: "Connect Nostr",
			fields: { "Account ID": "Enter an account ID.", "Secret key": "Enter the secret key." },
		},
		{
			channel: "Signal",
			connect: "Connect Signal",
			fields: { "Signal account (phone number)": "Enter the Signal account (phone number)." },
		},
	]) {
		test(`${channel} says beside each field what is missing`, async ({ page }) => {
			const rpc = await mockRpcs(page, { "channels.add": {} });
			await offerEveryChannel(page);
			await openChannel(page, channel);
			await page.getByRole("button", { name: connect, exact: true }).click();
			const [first] = Object.keys(fields);
			await expect(page.getByLabel(first, { exact: true })).toBeFocused();
			for (const [label, error] of Object.entries(fields)) {
				const field = page.getByLabel(label, { exact: true });
				await expect(field).toHaveAccessibleDescription(error);
				await expect(field).toHaveAttribute("aria-invalid", "true");
			}
			await page.getByLabel(first, { exact: true }).fill("value");
			await expect(page.getByLabel(first, { exact: true })).not.toHaveAttribute("aria-invalid");
			expect(rpc.params("channels.add")).toEqual([]);
		});
	}

	test("Teams takes the address of the tunnel that the remote access step has opened", async ({ page }) => {
		for (const connector of ["ngrok", "tailscale"]) {
			await page.route(`**/api/${connector}/status`, (route) => route.fulfill({ json: { enabled: false } }));
		}
		await page.route("**/api/cloudflare-tunnel/status", (route) =>
			route.fulfill({ json: { enabled: true, public_url: "https://antre.example.com" } }),
		);
		await offerEveryChannel(page);
		await openChannel(page, "Microsoft Teams");
		await expect(page.getByRole("textbox", { name: /^Public base URL/ })).toHaveValue("https://antre.example.com");
	});

	test("Telegram asks in French for the name of the bot, and opens the JSON that is wrong", async ({ page }) => {
		const rpc = await mockRpcs(page, { "channels.add": {} });
		await openStepInFrench(page, "Connectez un canal");
		await page.getByRole("button", { name: "Telegram", exact: true }).click();
		const connect = page.getByRole("button", { name: "Connecter le bot", exact: true });
		await connect.click();
		const username = page.getByLabel("Nom d’utilisateur du bot", { exact: true });
		await expect(username).toHaveAccessibleDescription("Saisissez le nom d’utilisateur du bot.");
		await expect(username).toBeFocused();

		await username.fill("my_bot");
		await page.locator('input[name="telegram_bot_token"]').fill("123:abc");
		const advanced = page.locator('textarea[name="channel_advanced_config"]');
		const summary = onboardingCard(page).locator("details", { has: advanced }).locator("summary");
		await summary.click();
		await advanced.fill("[]");
		await summary.click();
		await expect(advanced).toBeHidden();
		await connect.click();
		await expect(advanced).toBeVisible();
		await expect(advanced).toBeFocused();
		await expect(advanced).toHaveAttribute("aria-invalid", "true");
		expect(rpc.params("channels.add")).toEqual([]);
	});

	test("WhatsApp says what to scan, and tries again with what was typed", async ({ page }) => {
		const rpc = await mockRpcs(page, {
			"channels.add": {},
			"channels.remove": {},
			"channels.status": { channels: [] },
		});
		await openChannel(page, "WhatsApp");
		await page.getByLabel("Account ID (optional)", { exact: true }).fill("home");
		await page.getByRole("button", { name: "Start pairing", exact: true }).press("Enter");
		const pairing = page.getByRole("region", { name: "Pair your WhatsApp", exact: true });
		await expect(pairing).toBeFocused();
		await expect(pairing.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		await expect(pairing.getByText(/scan/i)).toHaveCount(0);

		const event = { channel_type: "whatsapp", account_id: "home" };
		const square = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 2 2'><rect width='1' height='1'/></svg>";
		rpc.emit("channel", { ...event, kind: "pairing_qr_code", qr_data: "2@mock", qr_svg: square });
		await expect(pairing.getByRole("img", { name: "QR code to pair WhatsApp", exact: true })).toBeVisible();
		await expect(
			pairing.getByText("In WhatsApp, open Settings › Linked devices › Link a device, then scan this QR code.", {
				exact: true,
			}),
		).toBeVisible();
		await expect(pairing.getByText(/terminal/i)).toHaveCount(0);

		rpc.emit("channel", { ...event, kind: "pairing_failed", reason: "The phone refused" });
		const failure = pairing.getByRole("alert");
		await expect(failure).toContainText("The pairing failed");
		await expect(failure).toContainText("The phone refused");
		await expect(pairing.getByText(/then scan this QR code/)).toHaveCount(0);

		const retry = failure.getByRole("button", { name: "Retry", exact: true });
		await mockRpcs(page, { "channels.remove": { __error: "the store is busy" } });
		await retry.click();
		await expect(failure).toContainText("the store is busy");
		await mockRpcs(page, { "channels.remove": {} });
		await retry.click();
		await expect(pairing.getByText("Waiting for the QR code…", { exact: true })).toBeVisible();
		const asked = { type: "whatsapp", account_id: "home" };
		expect(rpc.params("channels.remove")).toEqual([asked, asked]);
		const [first, second] = rpc.params("channels.add");
		expect(second).toEqual(first);
		expect(second.account_id).toBe("home");
	});

	test("writing a name leaves the rest of the identity to what the server knows", async ({ page }) => {
		let release;
		const typed = new Promise((resolve) => {
			release = resolve;
		});
		await page.goto("/onboarding");
		expect(await moveToChannelStep(page)).toBe(true);
		await page.route("**/api/gon*", async (route) => {
			const response = await route.fetch();
			await typed;
			const identity = { user_name: "Someone", name: "Rex", emoji: "🦊", theme: "calm fox" };
			await route.fulfill({ json: { ...(await response.json()), identity } });
		});
		await page.getByRole("button", { name: "Skip for now", exact: true }).click();
		await page.getByPlaceholder("e.g. Alice").fill("Alice");
		release();
		await expect(page.getByPlaceholder("e.g. Rex")).toHaveValue("Rex");
		await expect(page.getByRole("textbox", { name: "Personality", exact: true })).toHaveValue("calm fox");
		await expect(page.getByPlaceholder("e.g. Alice")).toHaveValue("Alice");
	});
});
