const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

const TOOLS = [
	{ name: "exec", description: "Runs a command" },
	{ name: "memory_save", description: "Keeps a fact" },
	{ name: "memory_search", description: "Finds a fact" },
	...Array.from({ length: 30 }, (_, index) => ({ name: `mcp__notes__page_${index}`, description: "Reads a page" })),
];

test.describe("Settings > Tools", () => {
	test("a long list is folded by group, and a search opens the groups that match", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "chat.context": { tools: TOOLS }, "node.list": [] });
		await navigateAndWait(page, "/settings/tools");

		await expect(page.getByText("33 registered tools", { exact: true })).toBeVisible();
		const memory = page.getByRole("list", { name: "Memory", exact: true });
		await expect(page.getByText("memory_save", { exact: true })).toBeHidden();
		await page.getByText("Memory 2", { exact: true }).click();
		await expect(memory.getByRole("listitem")).toHaveCount(2);

		const search = page.getByRole("searchbox", { name: "Search for a tool", exact: true });
		await search.fill("page_7");
		await expect(page.getByRole("list", { name: "MCP servers", exact: true }).getByRole("listitem")).toHaveCount(1);
		await expect(memory).toHaveCount(0);
		await search.fill("nothing like it");
		await expect(page.getByText("No tool matches “nothing like it”", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the tools of Antre are sorted by what they act on", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const names = [
			"exec",
			"shell_output",
			"Read",
			"git_push",
			"propose_session",
			"teams_read_message",
			"mcp_add",
			"calc",
		];
		await mockRpcs(page, { "chat.context": { tools: names.map((name) => ({ name })) }, "node.list": [] });
		await navigateAndWait(page, "/settings/tools");

		for (const [group, tools] of [
			["Commands and machines", ["exec", "shell_output"]],
			["Files and code", ["git_push", "Read"]],
			["Sessions", ["propose_session"]],
			["Messages and connectors", ["teams_read_message"]],
			["MCP servers", ["mcp_add"]],
			["Other", ["calc"]],
		]) {
			const list = page.getByRole("list", { name: group, exact: true }).getByRole("listitem");
			await expect(list).toContainText(tools);
		}
		expect(pageErrors).toEqual([]);
	});

	test("tools that cannot be read are not shown as a session without tools", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let answer = { __error: "no active session" };
		await mockRpcs(page, { "chat.context": () => answer, "node.list": [] });
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/settings/tools");

		const problem = page.locator("#pageContent").getByRole("alert");
		await expect(problem).toContainText("Impossible de lire les outils");
		await expect(page.getByText("Aucun outil n’est actuellement exposé à cette session.")).toHaveCount(0);
		answer = { tools: TOOLS.slice(0, 3) };
		await problem.getByRole("button", { name: "Réessayer", exact: true }).click();
		await expect(page.getByText("3 outils enregistrés", { exact: true })).toBeVisible();
		await expect(page.getByRole("list", { name: "Mémoire", exact: true }).getByRole("listitem")).toHaveCount(2);
		await expect(problem).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
