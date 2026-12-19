const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, waitForWsConnected } = require("../helpers");

test.describe("Run detail", () => {
	test("sessions.run_detail answers with the messages and the summary of a run", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);

		const { payload } = await expectRpcOk(page, "sessions.run_detail", {
			sessionKey: "main",
			runId: "nonexistent-run-id",
		});
		expect(payload).toEqual({
			runId: "nonexistent-run-id",
			messages: [],
			summary: { userMessages: 0, toolCalls: 0, assistantMessages: 0 },
		});

		expect(pageErrors).toEqual([]);
	});
});
