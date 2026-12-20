const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../mock-rpc");

const LONG = "relire chaque changement de la branche, corriger les tests puis tout résumer en une seule page";
const LONG_COMMAND =
	"docker run --rm --volume /srv/sauvegardes:/sauvegardes --env MODE=complet antre/sauvegarde:latest";
const STARTED = 1_780_000_000_000;

const HISTORY = [
	{ role: "user", content: `Peux-tu ${LONG} ?`, historyIndex: 0, run_id: "r1" },
	{ role: "assistant", content: "C’est fait.", historyIndex: 1, run_id: "r1", model: "m", provider: "p" },
	{ role: "user", content: "Et maintenant ?", historyIndex: 2, run_id: "r2" },
	{ role: "assistant", content: "Tout est prêt.", historyIndex: 3, run_id: "r2", model: "m", provider: "p" },
];

const ANSWERS = {
	"sessions.switch": {
		entry: { key: "main", label: "main", messageCount: HISTORY.length },
		history: HISTORY,
		historyOmitted: false,
		replying: false,
	},
	"sessions.versions": { key: "main", groups: [], filesChanged: false },
	"sessions.rewind_points": {
		points: HISTORY.filter((message) => message.role === "user").map((message) => ({
			index: message.historyIndex,
			text: message.content,
			hasAttachments: true,
			runIds: [message.run_id],
			filesChanged: true,
		})),
	},
	"sessions.truncate": { __error: { code: "INTERNAL", message: "le disque est plein" } },
	"chat.send": { queued: true },
	"goal.get": {
		goal: {
			sessionKey: "main",
			objective: `Continuer de ${LONG}`,
			criteria: "tous les tests passent",
			checkCommand: "npx playwright test --reporter=line --workers=4",
			status: "paused",
			maxTurns: 40,
			turnsUsed: 12,
			createdAtMs: STARTED,
			updatedAtMs: STARTED,
			lastReason: "il reste trois tests à corriger dans la page des réglages",
		},
	},
	"loop.get": {
		loop: {
			sessionKey: "main",
			prompt: `Toutes les heures, ${LONG}`,
			intervalSecs: 5400,
			nextAt: Date.now() + 3_900_000,
			iterations: 12,
			createdAt: STARTED,
			expiresAt: Date.now() + 7 * 86_400_000,
			reason: "attend la fin de la compilation",
		},
	},
	"shell_tasks.list": {
		tasks: ["running", "exited"].map((status, index) => ({
			id: `sh-${index}`,
			sessionKey: "main",
			command: LONG_COMMAND,
			status,
			exitCode: index ? 137 : null,
			error: null,
			startedAt: STARTED,
			finishedAt: index ? STARTED + 4_000_000 : null,
			outputBytes: 2048,
		})),
	},
	"delegation.list": {
		persistent: true,
		tasks: ["running", "failed"].map((status, index) => ({
			task_id: `task-${index}`,
			session_key: "main",
			status,
			task: `Demander à un sous-agent de ${LONG}`,
			model: "anthropic::claude-opus-5-5",
			preset: null,
			started_at: "2026-11-29T10:00:00Z",
			finished_at: index ? "2026-11-29T11:00:00Z" : null,
			elapsed_secs: 3600,
			iterations: 4,
			tool_calls_made: 8,
			error: index ? "interrompu par un redémarrage" : null,
			attempts: 3,
			resumable: true,
			delivered: false,
		})),
	},
};

/**
 * What is wrong in `root`: controls of one line whose heights differ by more than 2 px (the round button that sends is
 * larger on purpose), texts that are cut and that no tooltip gives whole,
 * and what goes past the sides of the page.
 */
function roomFaults(root) {
	const faults = [];
	const about = (element) =>
		`${element.tagName} ${element.className} "${(element.ariaLabel ?? element.textContent).trim().slice(0, 40)}"`;
	const shown = [...root.querySelectorAll("*")].filter((element) => {
		const box = element.getBoundingClientRect();
		return (
			box.width > 1 &&
			box.height > 1 &&
			getComputedStyle(element).visibility !== "hidden" &&
			!element.closest(".sr-only")
		);
	});
	const buttons = shown.filter(
		(element) =>
			element.matches("button, [role=combobox]") && !element.matches(".an-item__hit, .an-choice, .composer-send"),
	);
	for (const [index, first] of buttons.entries()) {
		for (const second of buttons.slice(index + 1)) {
			const [one, other] = [first.getBoundingClientRect(), second.getBoundingClientRect()];
			const isOneLine =
				first.parentElement.parentElement === second.parentElement.parentElement ||
				first.parentElement === second.parentElement;
			const overlaps =
				Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > Math.min(one.height, other.height) / 2;
			if (isOneLine && overlaps && Math.abs(one.height - other.height) > 2) {
				faults.push(`${one.height} and ${other.height} px on one line: ${about(first)}, ${about(second)}`);
			}
		}
	}
	for (const element of shown) {
		const box = element.getBoundingClientRect();
		const { overflowX, overflowY, webkitLineClamp } = getComputedStyle(element);
		const isCut =
			(overflowX === "hidden" && element.scrollWidth > element.clientWidth + 1) ||
			(webkitLineClamp !== "none" && overflowY === "hidden" && element.scrollHeight > element.clientHeight + 1);
		if (isCut && !element.closest("[data-tip]")) faults.push(`cut: ${about(element)}`);
		if (box.left < -0.5 || box.right > innerWidth + 0.5) faults.push(`past the side: ${about(element)}`);
	}
	return faults;
}

const faultsOf = async (locator) =>
	(await Promise.all((await locator.all()).map((box) => box.evaluate(roomFaults)))).flat();

/** What stands around the messages. */
const WORK = ".thread-status, .chat-shelf, .chat-composer";

for (const width of [320, 390, 768, 1024]) {
	test.describe(`In French, ${width} px wide`, () => {
		test.use({ viewport: { width, height: 900 } });

		async function openChat(page) {
			const errors = watchPageErrors(page);
			await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
			const rpc = await mockRpcs(page, ANSWERS);
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			await waitForChatSessionReady(page);
			return { errors, rpc };
		}

		test("the bars of a goal and of a loop, and the trays", async ({ page }) => {
			const { errors } = await openChat(page);
			await expect(page.getByTestId("goal-banner")).toBeVisible();
			await expect(page.getByTestId("loop-banner")).toBeVisible();
			for (const text of [LONG, "ensuite"]) {
				await page.locator("#chatInput").fill(text);
				await page.locator("#chatInput").press("Enter");
			}
			await expect(page.locator("#queuedMessages [data-queued-seq]")).toHaveCount(2);
			for (const name of [/commandes? en arrière-plan/, /tâches? en arrière-plan/]) {
				await page.getByRole("button", { name }).click();
			}
			await page.mouse.move(0, 0);
			expect(await faultsOf(page.locator(WORK))).toEqual([]);
			expect(errors).toEqual([]);
		});

		test("a command to allow", async ({ page }) => {
			const { errors, rpc } = await openChat(page);
			const asked = { sessionKey: "main", createdAtMs: Date.now(), expiresAtMs: Date.now() + 90_000 };
			rpc.emit("exec.approval.requested", {
				...asked,
				requestId: "ap-1",
				command: LONG_COMMAND,
				reason: "Cette commande écrit hors du projet.",
				alwaysOptions: [LONG_COMMAND, "docker run *"],
			});
			await expect(page.locator(".approval-card")).toBeVisible();
			expect(await faultsOf(page.locator(WORK))).toEqual([]);
			expect(errors).toEqual([]);
		});

		test("the dialog that edits a message, when it is refused", async ({ page }) => {
			const { errors } = await openChat(page);
			await page.locator("#messages").getByRole("button", { name: "Modifier le message", exact: true }).first().click();
			const dialog = page.getByRole("dialog");
			await dialog.locator(".an-modal__foot").getByRole("button").last().click();
			await expect(dialog.getByText("le disque est plein")).toBeVisible();
			expect(await faultsOf(dialog)).toEqual([]);
			expect(errors).toEqual([]);
		});
	});
}

const FIELDS = Array.from({ length: 8 }, (_, index) => `Champ ${index + 1}`);

/** What waits for an answer above the message box, by the call that answers it. */
const REQUESTS = {
	"exec.approval.resolve": {
		event: "exec.approval.requested",
		payload: {
			requestId: "ap-1",
			command: `${LONG_COMMAND} && ${LONG_COMMAND}`,
			reason: "Cette commande écrit hors du projet.",
			alwaysOptions: [LONG_COMMAND, "docker run *", "docker *"],
		},
		button: "Autoriser une fois",
	},
	"questions.answer": {
		event: "questions.requested",
		payload: {
			id: "ask-1",
			kind: "ask",
			question: `Sur quelle branche faut-il ${LONG} ?`,
			options: ["main", "la branche de la page des réglages"],
			allowFreeText: true,
		},
		button: "main",
	},
	"questions.answer for a form": {
		event: "questions.requested",
		payload: {
			id: "form-1",
			kind: "elicitation",
			server: "tickets",
			message: "Les détails du ticket",
			schema: {
				type: "object",
				properties: Object.fromEntries(FIELDS.map((title) => [title, { type: "string", title }])),
			},
		},
		button: "Envoyer",
	},
};

/** Whether nothing stands over any line of it, not even a part that stays in view. */
function isWhole(element) {
	const range = document.createRange();
	range.selectNodeContents(element);
	const lines = [...range.getClientRects()].filter((line) => line.width > 1);
	return (
		lines.length > 0 &&
		lines.every((line) =>
			[line.left + 1, line.right - 1].every((x) =>
				element.contains(document.elementFromPoint(x, (line.top + line.bottom) / 2)),
			),
		)
	);
}

for (const [width, height] of [
	[1280, 800],
	[390, 844],
	[375, 667],
	[320, 568],
	[844, 390],
]) {
	test.describe(`In French, ${width} x ${height}`, () => {
		test.use({ viewport: { width, height } });

		for (const [name, { event, payload, button }] of Object.entries(REQUESTS)) {
			test(`a refused answer says why in view: ${name}`, async ({ page }) => {
				const errors = watchPageErrors(page);
				await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
				const refused = { __error: { code: "INTERNAL", message: "le disque est plein" } };
				// The smallest phone has no room for a goal too.
				const work = height === 568 ? { "goal.get": { goal: null } } : {};
				const rpc = await mockRpcs(page, { ...ANSWERS, ...work, [name.split(" ")[0]]: refused });
				await navigateAndWait(page, "/chats/main");
				await waitForWsConnected(page);
				await waitForChatSessionReady(page);
				rpc.emit(event, {
					sessionKey: "main",
					createdAtMs: Date.now(),
					expiresAtMs: Date.now() + 900_000,
					...payload,
				});
				const card = page.locator(".chat-requests .an-card");
				await card.getByRole("button", { name: button, exact: true }).click();
				const why = card.getByText(/^Impossible d’envoyer (votre|la) réponse\s: le disque est plein/);
				await expect(why).toHaveCount(1);
				await expect.poll(() => why.evaluate(isWhole)).toBe(true);
				await expect(card.getByRole("button").last()).toBeInViewport({ ratio: 1 });
				if (payload.kind === "elicitation") {
					const field = card.getByRole("textbox", { name: "Champ 5", exact: true });
					await field.focus();
					await field.press("x");
					await expect
						.poll(() =>
							field.evaluate((input) => {
								const { left, top, bottom } = input.getBoundingClientRect();
								return [top + 2, bottom - 2].every((y) => document.elementFromPoint(left + 8, y) === input);
							}),
						)
						.toBe(true);
				}
				expect(errors).toEqual([]);
			});
		}
	});
}
