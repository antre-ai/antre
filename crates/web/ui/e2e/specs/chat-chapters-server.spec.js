// The chapters of a stored session, from the gateway's own history endpoint: no route is mocked here.

const fs = require("node:fs");
const { dirname, join } = require("node:path");
const { expect, test } = require("../base-test");
const { createSession, navigateAndWait, waitForWsConnected } = require("../helpers");
const { DATA_DIR } = require("../side-panes-helpers");

const PAGE_SIZE = 120;

/** As the agent stores it: an assistant entry without text, which the history leaves out, then the result. */
function chapterEntries(id, title, summary) {
	const args = summary ? { title, summary } : { title };
	return [
		{
			role: "assistant",
			content: "",
			tool_calls: [{ id, type: "function", function: { name: "mark_chapter", arguments: JSON.stringify(args) } }],
		},
		{
			role: "tool_result",
			tool_call_id: id,
			tool_name: "mark_chapter",
			arguments: args,
			success: true,
			result: { title, summary },
		},
	];
}

/** Each chapter goes before the turn of its number. */
function storedHistory(turns, chapters) {
	const entries = [];
	for (let turn = 0; turn < turns; turn++) {
		const chapter = chapters.find((candidate) => candidate.turn === turn);
		if (chapter) entries.push(...chapterEntries(`chapter-${turn}`, chapter.title, chapter.summary));
		entries.push({ role: "user", content: `question ${turn}` });
		entries.push({ role: "assistant", content: `Reply ${turn}`, model: "m", provider: "p" });
	}
	return entries;
}

/** Writes the entries in a new session, then loads the page again so that nothing comes from the client's cache. */
async function openStoredSession(page, entries) {
	const pageErrors = await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await createSession(page);
	const key = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
	const file = join(DATA_DIR, "sessions/v1", `k${Buffer.from(key).toString("hex")}`, "history.jsonl");
	fs.mkdirSync(dirname(file), { recursive: true });
	fs.writeFileSync(file, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
	await page.reload();
	await waitForWsConnected(page);
	return { key, pageErrors };
}

function historyPage(page, key, cursor) {
	const query = cursor === null ? "" : `&cursor=${cursor}`;
	return page.evaluate(
		async (url) => {
			const response = await fetch(url);
			return response.json();
		},
		`/api/sessions/${encodeURIComponent(key)}/history?limit=${PAGE_SIZE}${query}`,
	);
}

for (const { name, turns } of [
	{ name: "a session of a few pages", turns: 150 },
	{ name: "a session long enough to be windowed", turns: 600 },
]) {
	test(`the gateway's chapters of ${name} reach the table of contents`, async ({ page }) => {
		const chapters = [
			{ turn: 5, title: "Exploration", summary: "Look around" },
			{ turn: Math.floor(turns / 2), title: "Implementation", summary: null },
			{ turn: turns - 5, title: "Verification", summary: null },
		];
		const entries = storedHistory(turns, chapters);
		const { key, pageErrors } = await openStoredSession(page, entries);

		const expected = chapters.map(({ title, summary }) => ({
			index: entries.findIndex((entry) => entry.role === "tool_result" && entry.result.title === title),
			title,
			summary,
		}));
		let cursor = null;
		let pages = 0;
		do {
			const answer = await historyPage(page, key, cursor);
			expect(answer.chapters).toEqual(expected);
			cursor = answer.nextCursor;
			pages += 1;
		} while (cursor !== null);
		expect(pages).toBeGreaterThan(2);

		const messages = page.locator("#messages");
		const heading = (title) => messages.getByRole("heading", { name: title, exact: true, level: 3 });
		await expect(heading("Verification")).toBeVisible();
		await expect(heading("Exploration")).toHaveCount(0);

		const toc = page.getByRole("navigation", { name: "Chapters", exact: true });
		const jumpTo = async (title) => {
			await toc.getByRole("button", { name: "3 chapters", exact: true }).click();
			for (const chapter of chapters) {
				await expect(page.getByRole("menuitem").filter({ hasText: chapter.title })).toHaveCount(1);
			}
			await page.getByRole("menuitem").filter({ hasText: title }).click();
			await expect(heading(title)).toBeInViewport();
		};
		for (const title of ["Exploration", "Verification", "Implementation"]) await jumpTo(title);

		expect(pageErrors).toEqual([]);
	});
}

test("reading up a windowed session never moves the message being read", async ({ page }) => {
	const { pageErrors } = await openStoredSession(page, storedHistory(350, []));
	const messages = page.locator("#messages");
	await expect(messages.getByText("question 349", { exact: true })).toBeInViewport();

	const reading = await messages.evaluate(async (box) => {
		const STEP = 800;
		const frames = async (count) => {
			for (let frame = 0; frame < count; frame++) await new Promise((done) => requestAnimationFrame(done));
		};
		const rows = () => [...box.querySelectorAll("[data-history-index]")];
		const drifts = [];
		let mostRows = 0;
		const atStart = () => box.scrollTop === 0 && rows()[0].dataset.historyIndex === "0";
		// The bound ends the loop when the first message cannot be reached.
		for (let step = 0; step < 400 && !atStart(); step++) {
			const middle = box.getBoundingClientRect().top + box.clientHeight / 2;
			const read = rows().find((row) => row.getBoundingClientRect().bottom > middle);
			const index = read.dataset.historyIndex;
			const before = read.getBoundingClientRect().top;
			const moved = Math.min(STEP, box.scrollTop);
			box.scrollTop -= moved;
			await frames(4);
			const after = box.querySelector(`[data-history-index="${index}"]`)?.getBoundingClientRect().top;
			const drift = after === undefined ? "unmounted" : Math.round(after - before - moved);
			if (drift === "unmounted" || Math.abs(drift) > 4) drifts.push({ index, drift });
			mostRows = Math.max(mostRows, rows().length);
		}
		return { drifts, firstIndex: Number(rows()[0].dataset.historyIndex), mostRows };
	});

	expect(reading.drifts).toEqual([]);
	expect(reading.firstIndex).toBe(0);
	expect(reading.mostRows).toBeLessThanOrEqual(400);
	expect(pageErrors).toEqual([]);
});
