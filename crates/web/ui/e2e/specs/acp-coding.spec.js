const path = require("node:path");
const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { chooseRowAction } = require("../row-menu");

const MOCK_AGENT = path.resolve(__dirname, "../mock-acp-agent.js");
const AGENT_NAME = "Mock ACP";
const AGENT_ID = "mock-acp";

async function openCodingAgents(page) {
	await navigateAndWait(page, "/settings/agents");
	await waitForWsConnected(page);
	await page.getByRole("tab", { name: "Coding agents", exact: true }).click();
}

function agentCard(page) {
	return page.locator(`[data-agent="acp:${AGENT_ID}"]`);
}

async function sendChat(page, text) {
	const input = page.locator("#chatInput");
	await input.fill(text);
	await input.press("Enter");
}

async function startAgentSession(page) {
	await openCodingAgents(page);
	await agentCard(page).getByRole("button", { name: "New session", exact: true }).click();
	await expect(page).toHaveURL(/\/chats\/session/);
	await waitForWsConnected(page);
	await expect(page.locator("#modelComboBtn")).toHaveText(AGENT_NAME);
}

test.describe("ACP coding agents", () => {
	test.describe.configure({ mode: "serial" });

	test.afterAll(async ({ browser }) => {
		const page = await browser.newPage();
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "external_agents.custom.remove", { id: AGENT_ID });
		await page.close();
	});

	test("an ACP agent added by its command starts a session with tool cards and a plan", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openCodingAgents(page);
		await page.getByRole("button", { name: "Add a coding agent", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Add a coding agent" });
		await dialog.getByLabel("Name").fill(AGENT_NAME);
		await dialog.getByLabel("Launch command").fill(process.execPath);
		await dialog.getByLabel("Arguments, one per line").fill(MOCK_AGENT);
		await dialog.getByRole("button", { name: "Add the agent", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		const installed = page.getByRole("list", { name: "Installed", exact: true });
		await expect(installed.getByRole("listitem").filter({ hasText: AGENT_NAME })).toBeVisible();
		await expect(agentCard(page)).toContainText("Added");

		await agentCard(page).getByRole("button", { name: "New session", exact: true }).click();
		await expect(page).toHaveURL(/\/chats\/session/);
		await waitForWsConnected(page);
		await expect(page.locator("#modelComboBtn")).toHaveText(AGENT_NAME);

		await sendChat(page, "update the notes");
		await expect(page.getByText("Mock agent updated the notes.", { exact: true })).toBeVisible();
		// The plan and the edit are consecutive calls, shown as one collapsed group.
		const group = page.getByTestId("tool-group").last();
		await group.getByTestId("tool-group-toggle").click();
		const edit = group.locator('.tool-card[data-tool-name="Edit"]');
		await expect(edit).toContainText("notes.md");
		await expect(edit.locator(".tool-diff-badge")).toHaveText("+1 −1");
		const plan = group.locator('.tool-card[data-tool-name="task_list"]');
		await plan.getByTestId("tool-toggle").click();
		await expect(plan.getByText("Update the notes", { exact: true })).toBeVisible();

		const activeItem = page.locator(".session-item.active");
		await expect(activeItem.locator(".session-agent-badge")).toHaveText(AGENT_NAME);
		expect(pageErrors).toEqual([]);
	});

	test("the session list filters by agent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const filter = page.getByRole("group", { name: "Filter sessions by agent" });
		await filter.getByRole("button", { name: AGENT_NAME, exact: true }).click();
		await expect(filter.getByRole("button", { name: AGENT_NAME, exact: true })).toHaveAttribute("aria-pressed", "true");
		const agentSessions = page.locator(".session-item", { has: page.locator(".session-agent-badge") });
		await expect(agentSessions.first()).toBeVisible();
		await expect(page.locator(".session-item:not(.active):not(:has(.session-agent-badge))")).toHaveCount(0);

		await filter.getByRole("button", { name: "Antre", exact: true }).click();
		await expect(page.locator(".session-item:not(.active) .session-agent-badge")).toHaveCount(0);
		await filter.getByRole("button", { name: "All", exact: true }).click();
		await expect(agentSessions.first()).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("ACP permission requests use the approval card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await startAgentSession(page);

		await sendChat(page, "edit with permission");
		const card = page.locator(".approval-dock .approval-card").first();
		await expect(card.locator(".approval-cmd")).toContainText("Edit notes.md");
		await card.getByRole("button", { name: "Allow once", exact: true }).click();
		await expect(page.getByText("Mock agent updated the notes.", { exact: true })).toBeVisible();

		await sendChat(page, "another edit with permission");
		const second = page.locator(".approval-dock .approval-card").first();
		await expect(second.locator(".approval-cmd")).toContainText("Edit notes.md");
		await second.getByRole("button", { name: "Deny", exact: true }).click();
		await expect(page.getByText("Mock agent left the notes alone.", { exact: true })).toBeVisible();
		await expect(page.locator(".approval-dock .approval-card")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("an earlier agent session resumes with its history", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openCodingAgents(page);
		await chooseRowAction(page, AGENT_NAME, "Resume…");
		const dialog = page.getByRole("dialog", { name: `Resume a ${AGENT_NAME} session` });
		const past = dialog.getByRole("listitem").filter({ hasText: "Fix the login bug" });
		await past.getByRole("button", { name: "Resume", exact: true }).click();

		await expect(page).toHaveURL(/\/chats\/session/);
		await waitForWsConnected(page);
		await expect(page.getByText("Why does the login fail?", { exact: true })).toBeVisible();
		await expect(page.getByText("The session cookie expired too early.", { exact: true })).toBeVisible();
		await expect(page.locator(".session-item.active")).toContainText("Fix the login bug");

		await sendChat(page, "carry on");
		await expect(page.getByText("Mock agent updated the notes.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
