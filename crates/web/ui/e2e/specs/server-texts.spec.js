// Things the server names by an id or a code are written in the language of the app.

const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const IN_FRENCH = () => localStorage.setItem("antre-locale", "fr");

async function doctorAnswers(page, checks) {
	await page.route("**/api/ssh/doctor", (route) =>
		route.fulfill({
			json: {
				ok: true,
				exec_host: "ssh",
				ssh_binary_available: true,
				paired_node_count: 0,
				managed_key_count: 2,
				encrypted_key_count: 1,
				managed_target_count: 1,
				pinned_target_count: 0,
				checks,
			},
		}),
	);
}

test.describe("Texts of the server in the language of the app", () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(IN_FRENCH);
	});

	test("built-in modes and sub-agents have no English text left", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/agents");
		await waitForWsConnected(page);

		const { modes } = (await expectRpcOk(page, "modes.list", {})).payload;
		const builtInModes = modes.filter((mode) => mode.builtIn);
		expect(builtInModes.length).toBeGreaterThan(5);
		await page.getByRole("tab", { name: /Modes/ }).click();
		const modesPanel = page.getByRole("tabpanel", { name: "Modes", exact: true });
		const concise = modesPanel.getByRole("listitem").filter({ hasText: "concise" });
		await expect(concise.getByText("Concis", { exact: true })).toBeVisible();
		await expect(concise.getByText("Réponses brèves et directes", { exact: true })).toBeVisible();
		const modesText = await modesPanel.innerText();
		for (const mode of builtInModes) expect(modesText, mode.id).not.toContain(mode.description);

		const { presets } = (await expectRpcOk(page, "agents.presets_list", {})).payload;
		const builtInPresets = presets.filter((preset) => preset.provenance === "built_in");
		expect(builtInPresets.length).toBeGreaterThan(3);
		await page.getByRole("tab", { name: /Sous-agents/ }).click();
		const presetsPanel = page.getByRole("tabpanel", { name: "Sous-agents", exact: true });
		await expect(presetsPanel.getByText("Relecteur", { exact: true })).toBeVisible();
		const presetsText = await presetsPanel.innerText();
		for (const preset of builtInPresets) expect(presetsText, preset.id).not.toContain(preset.theme);

		expect(pageErrors).toEqual([]);
	});

	test("an agent made from a built-in sub-agent keeps the words of the server", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/agents");
		await waitForWsConnected(page);
		const { presets } = (await expectRpcOk(page, "agents.presets_list", {})).payload;
		const reviewer = presets.find((preset) => preset.id === "reviewer");
		await page.getByRole("tab", { name: /Sous-agents/ }).click();
		const card = page
			.getByRole("tabpanel", { name: "Sous-agents", exact: true })
			.getByRole("listitem")
			.filter({ has: page.getByText("Relecteur", { exact: true }) });
		await card.getByRole("button", { name: "Créer un agent", exact: true }).click();
		await expect(card).toHaveCount(0);

		try {
			const { agents } = (await expectRpcOk(page, "agents.list", {})).payload;
			const agent = agents.find((entry) => entry.id === "reviewer");
			expect({ name: agent.name, theme: agent.theme }).toEqual({ name: reviewer.name, theme: reviewer.theme });
		} finally {
			await expectRpcOk(page, "agents.delete", { id: "reviewer" });
		}
		expect(pageErrors).toEqual([]);
	});

	test("/mode lists the modes in French and takes both names", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		const send = async (text) => {
			await page.locator("#chatInput").fill(text);
			await page.keyboard.press("Enter");
		};

		await send("/mode");
		const modes = page.locator("#messages").getByRole("list", { name: "Modes", exact: true });
		const concise = modes.getByRole("listitem").filter({ has: page.getByText("concise", { exact: true }) });
		await expect(concise.getByRole("button", { name: /^\d+\. Concis$/ })).toBeVisible();
		await expect(concise).toContainText("Réponses brèves et directes");
		await send("/mode concis");
		await expect(page.locator("#messages .msg.system").last()).toContainText("Concis");
		await send("/mode Technical");
		await expect(page.locator("#messages .msg.system").last()).toContainText("Technique");
		await send("/mode off");
		await expect(page.locator("#messages .msg.system").last()).not.toContainText("Technique");

		expect(pageErrors).toEqual([]);
	});

	test("the checks of the Nodes page say what to do, and unknown ones keep their sentence", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await doctorAnswers(page, [
			{
				id: "exec-host",
				level: "ok",
				title: "Execution backend",
				message: "Commands run over SSH",
				hint: "Change this from the chat node picker, or in tools.exec.host.",
				code: "execSsh",
			},
			{
				id: "ssh-route",
				level: "ok",
				title: "Active SSH route",
				message: "Using prod",
				code: "managedTarget",
				params: { label: "prod", target: "deploy@example.com" },
			},
			{
				id: "ssh-inventory",
				level: "ok",
				title: "Managed SSH inventory",
				message: "2 keys",
				code: "inventory",
				params: { keys: 2, targets: 1, pinnedTargets: 0, encryptedKeys: 1 },
			},
			{ id: "newer-check", level: "warn", title: "A newer check", message: "Told by the server", code: "unheardOf" },
		]);
		await navigateAndWait(page, "/settings/nodes");

		const checks = page.getByRole("list", { name: "Commandes sur d’autres machines", exact: true });
		await expect(checks.getByText("Où s’exécutent les commandes", { exact: true })).toBeVisible();
		await expect(
			page.getByText("Les commandes s’exécutent sur une autre machine, par SSH.", { exact: true }),
		).toBeVisible();
		await expect(page.getByText(/choisissez une autre machine dans son en-tête/)).toBeVisible();
		await expect(page.getByText("La cible utilisée est prod (deploy@example.com).", { exact: true })).toBeVisible();
		await expect(page.getByText("2 clés, 1 cible, 0 cible épinglée, 1 clé chiffrée.", { exact: true })).toBeVisible();
		await expect(page.getByText("A newer check", { exact: true })).toBeVisible();
		await expect(page.getByText("Told by the server", { exact: true })).toBeVisible();
		await expect(page.getByText("Attention", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("phone providers and voice personas have no English text left", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/phone");
		await waitForWsConnected(page);
		const { providers } = (await expectRpcOk(page, "phone.providers.all", {})).payload;
		expect(providers.length).toBeGreaterThan(0);
		await expect(page.getByText(/Le plus grand service d’appels/)).toBeVisible();
		const phoneText = await page.locator("#pageContent").innerText();
		for (const provider of providers) expect(phoneText, provider.id).not.toContain(provider.description);

		const { personas } = (await expectRpcOk(page, "voice.personas.list", {})).payload;
		const shipped = personas.filter((entry) => entry.isDefault);
		expect(shipped.length).toBeGreaterThan(0);
		await navigateAndWait(page, "/settings/voice");
		await waitForWsConnected(page);
		await page.getByRole("tab", { name: /Personas/ }).click();
		await expect(page.getByText("Narrateur", { exact: true })).toBeVisible();
		const voiceText = await page.locator("#pageContent").innerText();
		for (const { persona } of shipped) {
			expect(voiceText, persona.id).not.toContain(persona.description);
			expect(voiceText, persona.id).not.toContain(persona.prompt.profile);
		}

		expect(pageErrors).toEqual([]);
	});

	test("sandbox backends and the notice of the chat", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/sandbox/available-backends", (route) =>
			route.fulfill({
				json: {
					default: "auto",
					backends: [
						{ id: "docker", label: "Docker", kind: "local", available: true },
						{
							id: "wsl",
							label: "bubblewrap in WSL 2 (OS sandbox)",
							kind: "local",
							available: false,
							installHint: "Lightweight isolation without containers.",
						},
						{ id: "restricted-host", label: "Restricted Host (no isolation)", kind: "local", available: true },
					],
				},
			}),
		);
		await navigateAndWait(page, "/settings/sandboxes");
		await expect(page.getByRole("radio", { name: /Cette machine, avec des limites \(sans isolation\)/ })).toBeVisible();
		await expect(page.getByRole("radio", { name: /bubblewrap dans WSL 2/ })).toBeDisabled();
		await expect(page.locator("code", { hasText: "sudo apt install bubblewrap" })).toBeVisible();

		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "notice",
				title: "Sandbox",
				message: "Sandbox disabled — commands now run on host.",
				sandboxEnabled: false,
			},
		});
		await expect(page.locator("#messages .msg.system-notice").last()).toHaveText(
			"Bac à sable désactivé. Les commandes s’exécutent maintenant directement sur la machine qui héberge Antre.",
		);

		expect(pageErrors).toEqual([]);
	});
});
