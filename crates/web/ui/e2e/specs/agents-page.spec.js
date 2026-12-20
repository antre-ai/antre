const { expect, test } = require("../base-test");
const {
	expectNoPageHorizontalOverflow,
	expectRpcOk,
	navigateAndWait,
	rowButton,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");
const { lateAnswer, mockRpcs } = require("../account-mocks");
const { chooseRowAction } = require("../row-menu");

const AGENTS = {
	default_id: "main",
	agents: [
		{ id: "main", name: "Main", is_default: true },
		{ id: "writer", name: "Writer" },
	],
};
const PRESET = { id: "reader", name: "Reader", provenance: "custom", deletable: true };
const CODEX = { kind: "codex", name: "Codex", installed: true, isAcp: false };
const MINE = {
	kind: "acp",
	agentId: "mine",
	name: "Mine",
	installed: true,
	isAcp: true,
	custom: true,
	command: "/opt/homebrew/bin/npx",
	args: ["-y", "@example/a-coding-agent-with-a-long-name", "--permission-mode", "plan"],
};
const KIMI = { kind: "acp-kimi", name: "Kimi", installed: false, isAcp: true };

async function open(page, handlers, options) {
	const rpc = await mockRpcs(page, handlers, options);
	await navigateAndWait(page, "/settings/agents");
	return rpc;
}

test.describe("Agents settings, whatever the server answers", () => {
	test("the lists say that they load, then why they did not, and can be asked again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = true;
		const answer = (payload) => () => (locked ? { __error: "database is locked" } : payload);
		await open(
			page,
			{
				"agents.list": answer(AGENTS),
				"agents.presets_list": answer({ presets: [] }),
				"external_agents.list": answer([CODEX, KIMI]),
			},
			{ connectAfterMs: 2000 },
		);
		const panel = page.getByRole("tabpanel");
		await expect(panel.getByText("Loading…", { exact: true })).toBeVisible();
		await expect(panel.getByText("Could not load the agents: database is locked", { exact: true })).toBeVisible();
		await page.getByRole("tab", { name: /Sub-agents/ }).click();
		await expect(panel.getByText("Could not load the sub-agents: database is locked", { exact: true })).toBeVisible();
		await expect(panel.getByText("Every sub-agent already has its agent", { exact: true })).toHaveCount(0);
		locked = false;
		await panel.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(panel.getByText("Every sub-agent already has its agent", { exact: true })).toBeVisible();

		await page.getByRole("tab", { name: /^Agents/ }).click();
		await panel.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(panel.getByRole("listitem")).toHaveCount(2);
		expect(pageErrors).toEqual([]);
	});

	test("the coding agents are in two groups, and a failure is said", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = true;
		await open(page, {
			"external_agents.list": () => (locked ? { __error: "codex did not answer" } : [CODEX, KIMI]),
			"external_agents.custom.save": { __error: "disk is full" },
		});
		await waitForWsConnected(page);
		await page.getByRole("tab", { name: "Coding agents", exact: true }).click();
		const panel = page.getByRole("tabpanel");
		await expect(panel.getByText("Could not load the agents: codex did not answer", { exact: true })).toBeVisible();
		locked = false;
		await panel.getByRole("button", { name: "Retry", exact: true }).click();
		const group = (name) => panel.getByRole("region", { name, exact: true }).getByRole("listitem");
		await expect(group("Installed")).toHaveText([/Codex/]);
		await expect(group("Not installed")).toHaveText([/Kimi/]);
		await expect(rowButton(group("Not installed"), "New session")).toHaveCount(0);

		// A refresh that fails says so above the agents already known.
		locked = true;
		await page.getByRole("tab", { name: /^Sub-agents/ }).click();
		await page.getByRole("tab", { name: "Coding agents", exact: true }).click();
		await expect(panel.getByText("Could not load the agents: codex did not answer", { exact: true })).toBeVisible();
		await expect(group("Installed")).toHaveText([/Codex/]);

		await page.getByRole("button", { name: "Add a coding agent", exact: true }).click();
		const form = page.getByRole("dialog", { name: "Add a coding agent", exact: true });
		const add = form.getByRole("button", { name: "Add the agent", exact: true });
		await add.click();
		await expect(form.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
		await form.getByRole("textbox", { name: "Name", exact: true }).fill("Mine");
		await add.click();
		await expect(form.getByText("Enter the launch command.", { exact: true })).toBeVisible();
		await form.getByRole("textbox", { name: "Launch command", exact: true }).fill("/opt/mine");
		await add.click();
		await expect(form.getByRole("alert")).toHaveText("Could not add the agent: disk is full");
		await expect(form.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Mine");
		expect(pageErrors).toEqual([]);
	});

	test("on a phone, an added agent shows its whole launch command", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await open(page, { "external_agents.list": [MINE] });
		await page.getByRole("tab", { name: "Coding agents", exact: true }).click();
		const row = page.getByRole("tabpanel").getByRole("listitem").filter({ hasText: "Mine" });
		const command = row.getByText([MINE.command, ...MINE.args].join(" "), { exact: true });
		await expect(command).toBeVisible();
		const cut = await command.evaluate((element) => element.scrollWidth > element.parentElement.clientWidth);
		expect(cut).toBe(false);
		await expectNoPageHorizontalOverflow(page, "coding agents");
		expect(pageErrors).toEqual([]);
	});

	test("on the narrowest phone, a short name keeps its buttons beside it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 320, height: 700 });
		await open(page, {
			"agents.list": {
				default_id: "main",
				agents: [
					{ id: "main", name: "Main" },
					{ id: "ops", name: "Ops" },
				],
			},
		});
		const row = page.getByRole("listitem").filter({ has: page.getByText("Ops", { exact: true }) });
		const name = await row.getByText("Ops", { exact: true }).boundingBox();
		const edit = await rowButton(row, "Edit").boundingBox();
		expect(Math.abs(edit.y + edit.height / 2 - (name.y + name.height / 2))).toBeLessThanOrEqual(2);
		await expectNoPageHorizontalOverflow(page, "agents");
		expect(pageErrors).toEqual([]);
	});

	test("what the server refuses on an agent is said, with its reason", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await open(page, {
			"agents.list": AGENTS,
			"agents.presets_list": { presets: [PRESET] },
			"agents.delete": { __error: "sessions are busy" },
			"agents.set_default": { __error: "no such agent" },
			"agents.create": { __error: "agent 'reader' already exists" },
			"agents.preset.delete": { __error: "file is read-only" },
		});
		await waitForWsConnected(page);
		await chooseRowAction(page, "Writer", "Set as default");
		await expect(page.getByText("Could not set the default agent: no such agent", { exact: true })).toBeVisible();
		await chooseRowAction(page, "Writer", "Delete");
		const question = page.getByRole("alertdialog");
		await question.getByRole("button", { name: "Delete the agent", exact: true }).click();
		await expect(page.getByText("Could not delete the agent: sessions are busy", { exact: true })).toBeVisible();

		await page.getByRole("tab", { name: /Sub-agents/ }).click();
		await rowButton(page, "Create an agent").click();
		await expect(
			page.getByText("Could not create the agent: agent 'reader' already exists", { exact: true }),
		).toBeVisible();
		await chooseRowAction(page, "Reader", "Delete");
		await expect(question).toHaveAccessibleName("Delete the sub-agent “Reader”?");
		await question.getByRole("button", { name: "Delete the sub-agent", exact: true }).click();
		await expect(page.getByText("Could not delete the sub-agent: file is read-only", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("an agent saved without its settings says so, and the second try does not create it again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let refused = true;
		const rpc = await open(page, {
			"agents.list": AGENTS,
			"agents.create": { ok: true },
			"agents.update": { ok: true },
			"agents.identity.update_soul": () => (refused ? { __error: "disk is full" } : { ok: true }),
		});
		await waitForWsConnected(page);
		const create = page.getByRole("button", { name: "New agent", exact: true });
		await create.click();
		await page.getByRole("textbox", { name: "ID", exact: true }).fill("poet");
		await page.getByRole("textbox", { name: "Name", exact: true }).fill("Poet");
		await page.getByRole("textbox", { name: "Soul", exact: true }).fill("You write verses.");
		const save = page.getByRole("button", { name: "Create the agent", exact: true });
		await save.click();
		await expect(page.getByRole("alert")).toHaveText("The agent is saved, but not its soul: disk is full");
		refused = false;
		await save.click();
		await expect(create).toBeFocused();
		expect(rpc.params("agents.create")).toHaveLength(1);
		expect(rpc.params("agents.update")).toEqual([expect.objectContaining({ id: "poet", name: "Poet" })]);
		expect(rpc.params("agents.identity.update_soul")).toHaveLength(2);
		expect(pageErrors).toEqual([]);
	});

	test("leaving the form of an agent saved without its settings still shows the agent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let created = false;
		await open(page, {
			"agents.list": () => ({
				...AGENTS,
				agents: created ? [...AGENTS.agents, { id: "poet", name: "Poet" }] : AGENTS.agents,
			}),
			"agents.create": () => {
				created = true;
				return { ok: true };
			},
			"agents.identity.update_soul": { __error: "disk is full" },
		});
		await waitForWsConnected(page);
		await page.getByRole("button", { name: "New agent", exact: true }).click();
		await page.getByRole("textbox", { name: "ID", exact: true }).fill("poet");
		await page.getByRole("textbox", { name: "Name", exact: true }).fill("Poet");
		await page.getByRole("textbox", { name: "Soul", exact: true }).fill("You write verses.");
		await page.getByRole("button", { name: "Create the agent", exact: true }).click();
		await expect(page.getByRole("alert")).toHaveText("The agent is saved, but not its soul: disk is full");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(page.locator('[data-agent-id="poet"]')).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the fields of an agent wait for its values, and what is typed stays", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const soul = lateAnswer();
		const settings = lateAnswer();
		const mainSoul = lateAnswer();
		await open(page, {
			"agents.list": AGENTS,
			"agents.identity.get": ({ agent_id }) => (agent_id === "writer" ? soul.answer : mainSoul.answer),
			"agents.preset.get": () => settings.answer,
		});
		await waitForWsConnected(page);
		await rowButton(page.locator('[data-agent-id="writer"]'), "Edit").click();
		const soulField = page.getByRole("textbox", { name: "Soul", exact: true });
		const skills = page.getByRole("textbox", { name: "Allowed skills", exact: true });
		const toml = page.getByRole("textbox", { name: "Advanced configuration (TOML)", exact: true });
		await expect(soulField).toBeDisabled();
		await page.getByText("Capabilities", { exact: true }).click();
		await page.getByText("Advanced configuration (TOML)", { exact: true }).first().click();
		for (const field of [
			skills,
			page.getByRole("textbox", { name: "Denied skills", exact: true }),
			page.getByRole("combobox", { name: "Sandbox", exact: true }),
			page.getByRole("radio", { name: "Only the chosen ones", exact: true }),
			toml,
		]) {
			await expect(field).toBeDisabled();
		}
		soul.give({ soul: "Old soul" });
		await expect(soulField).toHaveValue("Old soul");
		await soulField.fill("My new soul");
		await expect(skills).toBeDisabled();
		settings.give({ toml: "timeout_secs = 45", fields: { skills: { allow: ["reading"] } } });
		await expect(skills).toBeEnabled();
		await expect(skills).toHaveValue("reading");
		await expect(toml).toHaveValue("timeout_secs = 45");
		await expect(soulField).toHaveValue("My new soul");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();

		// A new agent has nothing to lose: its soul can be written at once.
		await page.getByRole("button", { name: "New agent", exact: true }).click();
		await soulField.fill("You write verses.");
		mainSoul.give({ soul: "Soul of the main agent" });
		// This answer comes after the one that was late.
		await expectRpcOk(page, "agents.list", {});
		await expect(soulField).toHaveValue("You write verses.");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("button", { name: "New agent", exact: true }).click();
		await expect(soulField).toHaveValue("Soul of the main agent");
		expect(pageErrors).toEqual([]);
	});

	test("a soul that cannot be read is said, and is not replaced", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = true;
		const rpc = await open(page, {
			"agents.list": AGENTS,
			"agents.identity.get": () => (locked ? { __error: "disk is full" } : { soul: "Old soul" }),
			"agents.identity.update_soul": { ok: true },
			"agents.preset.get": { toml: "", fields: {} },
			"agents.update": { ok: true },
		});
		await waitForWsConnected(page);
		const edit = rowButton(page.locator('[data-agent-id="writer"]'), "Edit");
		await edit.click();
		await expect(
			page.getByText("Could not load the settings of this agent: disk is full", { exact: true }),
		).toBeVisible();
		const soulField = page.getByRole("textbox", { name: "Soul", exact: true });
		await expect(soulField).toBeDisabled();
		await page.getByRole("textbox", { name: "Name", exact: true }).fill("Poet");
		locked = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(soulField).toHaveValue("Old soul");
		await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Poet");
		locked = true;
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await edit.click();
		await expect(soulField).toBeDisabled();
		await page.getByRole("button", { name: "Save the agent", exact: true }).click();
		await expect(edit).toBeFocused();
		expect(rpc.params("agents.update")).toHaveLength(1);
		expect(rpc.params("agents.identity.update_soul")).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("the TOML of a sub-agent waits for its text, and does not drop the other fields", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = true;
		const saved = lateAnswer();
		const rpc = await open(page, {
			"agents.list": AGENTS,
			"agents.presets_list": { presets: [PRESET] },
			"agents.preset.get": () => (locked ? { __error: "disk is full" } : saved.answer),
			"agents.preset.update": { ok: true },
			"agents.preset.create": { ok: true },
		});
		await waitForWsConnected(page);
		await page.getByRole("tab", { name: /Sub-agents/ }).click();
		await chooseRowAction(page, "Reader", "Edit");
		// Said at the top of the form, not in the folded part.
		await expect(
			page.getByText("Could not load the TOML of this sub-agent: disk is full", { exact: true }),
		).toBeVisible();
		const toml = page.getByRole("textbox", { name: "Advanced configuration (TOML)", exact: true });
		const name = page.getByRole("textbox", { name: "Name", exact: true });
		await page.getByText("Advanced configuration (TOML)", { exact: true }).first().click();
		await expect(toml).toBeDisabled();
		locked = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(toml).toBeDisabled();
		await name.fill("Close reader");
		saved.give({ toml: "timeout_secs = 45" });
		await expect(toml).toHaveValue("timeout_secs = 45");
		await toml.fill("timeout_secs = 90");
		await page.getByRole("button", { name: "Save the sub-agent", exact: true }).click();
		await expect(page.getByRole("button", { name: "Actions for Reader", exact: true })).toBeFocused();
		expect(rpc.params("agents.preset.update")).toEqual([
			{ id: "reader", toml: "timeout_secs = 90" },
			{ id: "reader", name: "Close reader" },
		]);

		await page.getByRole("button", { name: "New sub-agent", exact: true }).click();
		await page.getByRole("textbox", { name: "ID", exact: true }).fill("critic");
		await name.fill("Critic");
		await page.getByText("Advanced configuration (TOML)", { exact: true }).first().click();
		await toml.fill("timeout_secs = 30");
		await page.getByRole("button", { name: "Create the sub-agent", exact: true }).click();
		await expect(page.getByRole("button", { name: "New sub-agent", exact: true })).toBeFocused();
		expect(rpc.params("agents.preset.create")).toEqual([{ id: "critic", toml: "timeout_secs = 30" }]);
		expect(rpc.params("agents.preset.update")[2]).toEqual({ id: "critic", name: "Critic" });
		expect(pageErrors).toEqual([]);
	});

	test("a refresh that fails keeps the agents on screen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = false;
		await open(page, {
			"agents.list": () => (locked ? { __error: "database is locked" } : AGENTS),
			"agents.set_default": () => {
				locked = true;
				return { ok: true };
			},
		});
		await waitForWsConnected(page);
		await chooseRowAction(page, "Writer", "Set as default");
		const panel = page.getByRole("tabpanel");
		await expect(panel.getByText("Could not load the agents: database is locked", { exact: true })).toBeVisible();
		await expect(panel.getByRole("listitem")).toHaveCount(2);
		await expect(panel.getByRole("listitem").filter({ hasText: "Default" })).toHaveText([/Writer/]);
		locked = false;
		await panel.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(panel.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
		await expect(panel.getByRole("listitem")).toHaveCount(2);
		expect(pageErrors).toEqual([]);
	});

	test("the main agent keeps the focus when its menu goes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let defaultId = "writer";
		await open(page, {
			"agents.list": () => ({
				default_id: defaultId,
				agents: AGENTS.agents.map((agent) => ({ ...agent, is_default: agent.id === defaultId })),
			}),
			"agents.set_default": ({ id }) => {
				defaultId = id;
				return { ok: true };
			},
		});
		await waitForWsConnected(page);
		const main = page.locator('[data-agent-id="main"]');
		await chooseRowAction(page, "Main", "Set as default");
		await expect(main.getByRole("button", { name: "Actions for Main", exact: true })).toHaveCount(0);
		await expect(rowButton(main, "Edit")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("closing a form gives the focus back to the row it came from", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await open(page, { "agents.list": AGENTS, "agents.presets_list": { presets: [PRESET] } });
		await waitForWsConnected(page);
		const edit = rowButton(page.locator('[data-agent-id="writer"]'), "Edit");
		await edit.focus();
		await page.keyboard.press("Enter");
		// The form takes the place of the page: the keyboard and the screen reader go on from its title.
		await expect(page.getByRole("heading", { name: "Edit Writer", exact: true })).toBeFocused();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(edit).toBeFocused();
		await page.getByRole("tab", { name: /Sub-agents/ }).click();
		await chooseRowAction(page, "Reader", "Edit");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(page.getByRole("button", { name: "Actions for Reader", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("in French, the buttons name what they do, and the limits are explained below their field", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await open(page, { "agents.list": AGENTS, "agents.presets_list": { presets: [PRESET] } });
		await waitForWsConnected(page);
		await page.getByRole("tab", { name: /Sous-agents/ }).click();
		await page.getByRole("button", { name: "Nouveau sous-agent", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Nouveau sous-agent", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Créer le sous-agent", exact: true })).toBeVisible();
		await expect(page.getByRole("textbox", { name: "Outils autorisés", exact: true })).toHaveAccessibleDescription(
			"Séparez-les par des virgules. Laissez vide pour tout autoriser.",
		);
		await page.getByRole("button", { name: "Annuler", exact: true }).click();
		await page.getByRole("tab", { name: "Agents de code", exact: true }).click();
		await expect(page.getByRole("button", { name: "Ajouter un agent de code", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
