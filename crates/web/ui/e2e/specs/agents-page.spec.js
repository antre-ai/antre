const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");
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
		await expect(panel.getByText("Every sub-agent is already a chat agent.", { exact: true })).toHaveCount(0);
		locked = false;
		await panel.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(panel.getByText("Every sub-agent is already a chat agent.", { exact: true })).toBeVisible();

		await page.getByRole("tab", { name: /Chat agents/ }).click();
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
		await expect(group("Not installed").getByRole("button", { name: "New session", exact: true })).toHaveCount(0);

		await page.getByRole("button", { name: "Add ACP agent", exact: true }).click();
		const form = page.getByRole("dialog", { name: "Add an ACP agent", exact: true });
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
		await page.getByRole("button", { name: "Add to chat", exact: true }).click();
		await expect(
			page.getByText("Could not add it to the chat: agent 'reader' already exists", { exact: true }),
		).toBeVisible();
		await chooseRowAction(page, "Reader", "Delete");
		await expect(question).toHaveAccessibleName('Delete sub-agent "Reader"?');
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

	test("closing a form gives the focus back to the row it came from", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await open(page, { "agents.list": AGENTS, "agents.presets_list": { presets: [PRESET] } });
		await waitForWsConnected(page);
		const edit = page.locator('[data-agent-id="writer"]').getByRole("button", { name: "Edit", exact: true });
		await edit.click();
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
		await expect(page.getByRole("button", { name: "Ajouter un agent ACP", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
