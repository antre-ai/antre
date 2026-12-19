const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected, watchPageErrors } = require("../helpers");

async function clearChatAndWait(page) {
	await expectRpcOk(page, "chat.clear", {});
	await expect.poll(() => page.locator("#messages .msg").count(), { timeout: 10_000 }).toBe(0);
}
async function waitForChatSessionReady(page) {
	await page.waitForFunction(
		async () => {
			var appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) return false;
			var appUrl = new URL(appScript.src, window.location.origin);
			var prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			var state = await import(`${prefix}js/state.js`);
			return state.subscribed && !(state.sessionSwitchInProgress || state.chatBatchLoading);
		},
		{ timeout: 10_000 },
	);
}

async function mockRpcErrorResponse(page, method, message) {
	await page.evaluate(
		async ({ targetMethod, errorMessage }) => {
			var appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app module script not found");
			var appUrl = new URL(appScript.src, window.location.origin);
			var prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			var stateModule = await import(`${prefix}js/state.js`);
			var ws = stateModule.ws;
			if (!ws) throw new Error("websocket unavailable");

			if (!window.__origWebsocketSpecWsSend) {
				window.__origWebsocketSpecWsSend = ws.send.bind(ws);
			}

			ws.send = (payload) => {
				try {
					var parsed = JSON.parse(payload);
					if (parsed?.method === targetMethod) {
						var resolver = stateModule.pending?.[parsed.id];
						if (typeof resolver === "function") {
							delete stateModule.pending[parsed.id];
							resolver({
								ok: false,
								error: {
									code: "INTERNAL",
									message: errorMessage,
								},
							});
						}
						return;
					}
				} catch (_err) {
					// Fall through to the original sender.
				}
				return window.__origWebsocketSpecWsSend(payload);
			};
		},
		{ targetMethod: method, errorMessage: message },
	);
}

async function mockRpcOkResponse(page, method, payload) {
	await page.evaluate(
		async ({ targetMethod, responsePayload }) => {
			var appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app module script not found");
			var appUrl = new URL(appScript.src, window.location.origin);
			var prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			var stateModule = await import(`${prefix}js/state.js`);
			var ws = stateModule.ws;
			if (!ws) throw new Error("websocket unavailable");

			if (!window.__origWebsocketSpecWsSend) {
				window.__origWebsocketSpecWsSend = ws.send.bind(ws);
			}

			ws.send = (rawPayload) => {
				try {
					var parsed = JSON.parse(rawPayload);
					if (parsed?.method === targetMethod) {
						var resolver = stateModule.pending?.[parsed.id];
						if (typeof resolver === "function") {
							delete stateModule.pending[parsed.id];
							resolver({ ok: true, payload: responsePayload });
						}
						return;
					}
				} catch (_err) {
					// Fall through to the original sender.
				}
				return window.__origWebsocketSpecWsSend(rawPayload);
			};
		},
		{ targetMethod: method, responsePayload: payload },
	);
}
test.describe("WebSocket connection lifecycle", () => {
	test("status shows connected after page load", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/");
		await waitForWsConnected(page);

		await expect(page.locator("#statusDot")).toHaveClass(/connected/);
		// When connected, statusText is intentionally cleared to ""
		await expect(page.locator("#statusText")).toHaveText("");
		expect(pageErrors).toEqual([]);
	});

	test("chat.clear emits session_cleared chat event", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);

		await page.evaluate(async () => {
			const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app module script not found");
			const appUrl = new URL(appScript.src, window.location.origin);
			const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			const events = await import(`${prefix}js/events.js`);

			window.__chatWsEvents = [];
			if (window.__chatWsEventsOff) {
				window.__chatWsEventsOff();
			}
			window.__chatWsEventsOff = events.onEvent("chat", (payload) => {
				window.__chatWsEvents.push(payload);
			});
		});

		await expectRpcOk(page, "chat.clear", {});

		await expect
			.poll(
				() =>
					page.evaluate(
						() =>
							window.__chatWsEvents.filter(
								(payload) => payload?.state === "session_cleared" && payload?.sessionKey === "main",
							).length,
					),
				{ timeout: 10_000 },
			)
			.toBeGreaterThan(0);

		await page.evaluate(() => {
			if (window.__chatWsEventsOff) {
				window.__chatWsEventsOff();
				window.__chatWsEventsOff = null;
			}
		});
		expect(pageErrors).toEqual([]);
	});

	test("memory info updates from tick events", async ({ page }) => {
		await page.goto("/");
		await waitForWsConnected(page);

		// tick events carry memory stats; wait for memoryInfo to populate
		await expect(page.locator("#memoryInfo")).not.toHaveText("", {
			timeout: 15_000,
		});
	});

	test("connection persists across SPA navigation", async ({ page }) => {
		await page.goto("/");
		await waitForWsConnected(page);

		// Navigate to a different page within the SPA
		await page.goto("/settings");
		await expect(page.locator("#pageContent")).not.toBeEmpty();

		// WebSocket should remain connected through client-side navigation
		await expect(page.locator("#statusDot")).toHaveClass(/connected/);

		// Navigate back to chat
		await page.goto("/chats/main");
		await expect(page.locator("#pageContent")).not.toBeEmpty();
		await expect(page.locator("#statusDot")).toHaveClass(/connected/);
	});

	test("health endpoint responds", async ({ request }) => {
		// Verify the server is healthy via the HTTP health endpoint
		const resp = await request.get("/health");
		expect(resp.ok()).toBeTruthy();
	});

	test("RPC timeouts identify the slow method instead of reporting disconnect", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const warnings = [];
		page.on("console", (msg) => {
			if (msg.type() === "warning") warnings.push(msg.text());
		});
		await page.goto("/");
		await waitForWsConnected(page);

		const res = await page.evaluate(async () => {
			const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app module script not found");

			const appUrl = new URL(appScript.src, window.location.origin);
			const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			const helpers = await import(`${prefix}js/helpers.js`);
			const state = await import(`${prefix}js/state.js`);
			const originalWs = state.ws;
			const originalTimeout = window.__antreTestRpcTimeoutMs;

			try {
				window.__antreTestRpcTimeoutMs = 1_000;
				state.setWs({
					readyState: WebSocket.OPEN,
					send() {
						// Intentionally never resolves; this exercises the client timeout path.
					},
				});

				return await helpers.sendRpc("test.slow_method", {});
			} finally {
				state.setWs(originalWs);
				window.__antreTestRpcTimeoutMs = originalTimeout;
			}
		});

		expect(res).toMatchObject({
			ok: false,
			error: {
				code: "TIMEOUT",
			},
		});
		expect(res.error.message).toContain("test.slow_method");
		expect(res.error.message).not.toContain("WebSocket disconnected");
		expect(warnings.some((warning) => warning.includes("RPC request timed out"))).toBeTruthy();
		expect(warnings.some((warning) => warning.includes("test.slow_method"))).toBeTruthy();
		expect(pageErrors).toEqual([]);
	});

	test("RPC timeout honors server-configured gon rpc_timeout_ms", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/");
		await waitForWsConnected(page);

		const { res, elapsedMs } = await page.evaluate(async () => {
			const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app module script not found");

			const appUrl = new URL(appScript.src, window.location.origin);
			const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			const helpers = await import(`${prefix}js/helpers.js`);
			const state = await import(`${prefix}js/state.js`);
			const gon = await import(`${prefix}js/gon.js`);
			const originalWs = state.ws;
			const originalGon = gon.get("rpc_timeout_ms");
			// The test-only window override must be unset so the gon value is used.
			window.__antreTestRpcTimeoutMs = undefined;

			try {
				gon.set("rpc_timeout_ms", 1_000);
				state.setWs({
					readyState: WebSocket.OPEN,
					send() {
						// Never resolves; the gon-configured timeout should fire.
					},
				});

				const start = performance.now();
				const res = await helpers.sendRpc("test.slow_method", {});
				return { res, elapsedMs: performance.now() - start };
			} finally {
				state.setWs(originalWs);
				gon.set("rpc_timeout_ms", originalGon);
			}
		});

		expect(res).toMatchObject({ ok: false, error: { code: "TIMEOUT" } });
		// Proves the 1000ms gon value was applied rather than the 5000ms default.
		expect(elapsedMs).toBeLessThan(3_000);
		expect(pageErrors).toEqual([]);
	});

	test("final chat text is kept when it includes tool output plus analysis", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);

		await expectRpcOk(page, "chat.clear", {});

		const toolOutput = "Linux antre-antre-sandbox-main 6.12.28 #1 SMP Tue May 20 15:19:05 UTC 2025 aarch64 GNU/Linux";
		const finalText =
			"The command executed successfully. The output shows:\n- Kernel name: Linux\n- Hostname: antre-antre-sandbox-main\n\n" +
			toolOutput;

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_end",
				toolCallId: "echo-test",
				success: true,
				result: { stdout: toolOutput, stderr: "", exit_code: 0 },
			},
		});

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "delta",
				text: finalText,
			},
		});

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: finalText,
				messageIndex: 999,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "text",
			},
		});

		await expect(
			page.locator("#messages .msg.assistant").filter({ hasText: "command executed successfully" }),
		).toBeVisible();
		await expect(
			page.locator("#messages .msg.assistant").filter({ hasText: "antre-antre-sandbox-main" }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("markdown and ansi tables render as structured HTML tables", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);
		await clearChatAndWait(page);

		const markdownTableText = [
			"Here are nearby cafes:",
			"",
			"| # | Cafe | Rating |",
			"|---|------|--------|",
			"| 1 | **Mellis Cafe** | ⭐4.8 |",
			"| 2 | **Scullery** | ⭐4.7 |",
		].join("\n");

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: markdownTableText,
				messageIndex: 999905,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "text",
			},
		});

		const markdownAssistant = page.locator("#messages .msg.assistant").last();
		const markdownTable = markdownAssistant.locator("table.msg-table");
		await expect(markdownTable).toHaveCount(1);
		await expect(markdownTable.locator("thead th")).toHaveText(["#", "Cafe", "Rating"]);
		await expect(markdownTable.locator("tbody tr")).toHaveCount(2);
		await expect(markdownTable.locator("tbody tr").first().locator("strong")).toHaveText("Mellis Cafe");

		const ansiTableText = [
			"Same data from an ANSI output table:",
			"",
			"\u001b[32m+----+--------------------+\u001b[0m",
			"\u001b[32m| #  | Cafe               |\u001b[0m",
			"\u001b[32m+----+--------------------+\u001b[0m",
			"\u001b[32m| 1  | Mellis Cafe        |\u001b[0m",
			"\u001b[32m| 2  | The Coffee Movement |\u001b[0m",
			"\u001b[32m+----+--------------------+\u001b[0m",
		].join("\n");

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: ansiTableText,
				messageIndex: 999906,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "text",
			},
		});

		const ansiAssistant = page.locator("#messages .msg.assistant").last();
		const ansiTable = ansiAssistant.locator("table.msg-table");
		await expect(ansiTable).toHaveCount(1);
		await expect(ansiTable.locator("thead th")).toHaveText(["#", "Cafe"]);
		await expect(ansiTable.locator("tbody tr")).toHaveCount(2);
		await expect(ansiAssistant).not.toContainText("\u001b[");
		expect(pageErrors).toEqual([]);
	});

	test("final footer shows token speed in the colour of the line", async ({ page }) => {
		await page.goto("/chats/main");
		await waitForWsConnected(page);
		await clearChatAndWait(page);

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: "slow reply",
				messageIndex: 999903,
				model: "test-model",
				provider: "test-provider",
				inputTokens: 100,
				outputTokens: 6,
				durationMs: 3000,
				replyMedium: "text",
			},
		});

		const footer = page.locator("#messages .msg.assistant").last().locator(".msg-model-footer");
		await expect(footer.getByText("2.00 tok/s", { exact: true })).toBeVisible();

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: "fast reply",
				messageIndex: 999904,
				model: "test-model",
				provider: "test-provider",
				inputTokens: 120,
				outputTokens: 90,
				durationMs: 2000,
				replyMedium: "text",
			},
		});

		const speed = footer.getByText("45.0 tok/s", { exact: true });
		await expect(speed).toBeVisible();
		const colours = await speed.evaluate((el) => [el, el.parentElement].map((node) => getComputedStyle(node).color));
		expect(colours[0]).toBe(colours[1]);
	});

	test("voice fallback action and warning render for voice final without audio", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);
		await clearChatAndWait(page);

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: "voice fallback should be available",
				messageIndex: 999901,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "voice",
				audioWarning: "TTS synthesis failed: timeout",
			},
		});

		var assistant = page.locator("#messages .msg.assistant").last();
		await expect(assistant).toContainText("voice fallback should be available");
		await expect(assistant.getByTestId("voice-warning")).toContainText("timeout");
		await expect(assistant.getByRole("button", { name: "Voice it", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("voice fallback action shows error when generation RPC fails", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await clearChatAndWait(page);
		await mockRpcErrorResponse(page, "sessions.voice.generate", "Voice generation failed for test.");

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: "try generating voice now",
				messageIndex: 999902,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "voice",
			},
		});

		var assistant = page.locator("#messages .msg.assistant").last();
		await expect(assistant).toContainText("try generating voice now");
		var voiceBtn = assistant.getByRole("button", { name: "Voice it", exact: true });
		await expect(voiceBtn).toBeVisible();
		await voiceBtn.click();
		await expect(page.getByTestId("toast").getByText(/Voice generation failed for test/)).toBeVisible();
		await expect(voiceBtn).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});

	test("voice fallback action shows generated TTS provider", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await clearChatAndWait(page);
		await mockRpcOkResponse(page, "sessions.voice.generate", {
			audio: "media/main/voice-msg-999903.ogg",
			ttsProvider: "openai",
		});

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: "generate provider metadata",
				messageIndex: 999903,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "voice",
			},
		});

		var assistant = page.locator("#messages .msg.assistant").last();
		var voiceBtn = assistant.getByRole("button", { name: "Voice it", exact: true });
		await expect(voiceBtn).toBeVisible();
		await voiceBtn.click();
		await expect(assistant.getByTestId("voice-provider")).toHaveText("Voice by OpenAI TTS");
		expect(pageErrors).toEqual([]);
	});

	test("final event is rendered even if switchInProgress gets stuck", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "chat.clear", {});

		await page.evaluate(async () => {
			const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app module script not found");
			const appUrl = new URL(appScript.src, window.location.origin);
			const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			const sessionStoreModule = await import(`${prefix}js/stores/session-store.js`);
			const stateModule = await import(`${prefix}js/state.js`);
			sessionStoreModule.sessionStore.switchInProgress.value = true;
			stateModule.setSessionSwitchInProgress(true);
		});

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: "render this final despite stale switch flag",
				messageIndex: 991001,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "text",
				runId: "run-stuck-switch-final",
			},
		});

		await expect(
			page.locator("#messages .msg.assistant").filter({ hasText: "render this final despite stale switch flag" }),
		).toBeVisible();
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
					if (!appScript) return null;
					const appUrl = new URL(appScript.src, window.location.origin);
					const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
					const sessionStoreModule = await import(`${prefix}js/stores/session-store.js`);
					return sessionStoreModule.sessionStore.switchInProgress.value;
				}),
			)
			.toBe(false);

		expect(pageErrors).toEqual([]);
	});

	test("out-of-order tool events still resolve exec card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);

		await expectRpcOk(page, "chat.clear", {});

		const toolCallId = "reorder-exec-1";
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_end",
				toolCallId,
				toolName: "exec",
				success: true,
				result: { stdout: "ok", stderr: "", exit_code: 0 },
			},
		});

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_start",
				toolCallId,
				toolName: "exec",
				arguments: { command: "df -h" },
			},
		});

		const card = page.locator(`#tool-${toolCallId}`);
		await expect(card).toBeVisible();
		await expect(card).toHaveAttribute("data-tool-state", "ok");
		await expect(card.getByTestId("tool-running")).toHaveCount(0);
		await expect(card.getByTestId("tool-body")).toContainText("ok");
		expect(pageErrors).toEqual([]);
	});

	test("final event clears stale running exec status when tool end is missed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);

		await expectRpcOk(page, "chat.clear", {});

		const toolCallId = "stale-exec-1";
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_start",
				toolCallId,
				toolName: "exec",
				arguments: { command: "df -h" },
			},
		});

		await expect(page.locator(`#tool-${toolCallId}`).getByTestId("tool-running")).toBeVisible();

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: "done",
				messageIndex: 999999,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "text",
			},
		});

		await expect(page.locator(`#tool-${toolCallId}`)).toHaveAttribute("data-tool-state", "ok");
		await expect(page.locator(`#tool-${toolCallId}`).getByTestId("tool-running")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("map links render place name with right-side rating details", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);

		await expectRpcOk(page, "chat.clear", {});

		const toolCallId = "map-links-icons-1";
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_start",
				toolCallId,
				toolName: "show_map",
				arguments: { label: "Tartine Bakery ⭐4.7 - Open till 4PM" },
			},
		});

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_end",
				toolCallId,
				toolName: "show_map",
				success: true,
				result: {
					label: "Tartine Bakery ⭐4.7 - Open till 4PM",
					map_links: {
						provider: "google_maps",
						url: "https://www.google.com/maps/search/?api=1&query=Tartine+Bakery&center=37.7615,-122.4241",
						google_maps: "https://www.google.com/maps/search/?api=1&query=Tartine+Bakery&center=37.7615,-122.4241",
					},
				},
			},
		});

		const card = page.locator(`#tool-${toolCallId}`);
		await expect(card).toBeVisible();
		await expect(card.locator("img.map-service-icon")).toHaveCount(0);
		const mapLink = card.getByRole("link");
		await expect(mapLink).toHaveCount(1);
		await expect(mapLink).toHaveText("Tartine Bakery");
		await expect(card.getByText("⭐4.7 - Open till 4PM", { exact: true })).toBeVisible();
		await expect(mapLink).toHaveAttribute("title", 'Open "Tartine Bakery ⭐4.7 - Open till 4PM" in maps');
		await expect(card.locator('a:has-text("Tartine Bakery")')).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("map links render per-point groups when show_map returns points", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);

		await expectRpcOk(page, "chat.clear", {});

		const toolCallId = "map-links-points-1";
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_start",
				toolCallId,
				toolName: "show_map",
				arguments: { label: "Breakfast spots" },
			},
		});

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_end",
				toolCallId,
				toolName: "show_map",
				success: true,
				result: {
					label: "Breakfast spots",
					map_links: {
						provider: "google_maps",
						url: "https://www.google.com/maps/search/?api=1&query=Breakfast+spots&center=37.788473,-122.408997",
						google_maps: "https://www.google.com/maps/search/?api=1&query=Breakfast+spots&center=37.788473,-122.408997",
					},
					points: [
						{
							label: "Sears Fine Food",
							latitude: 37.788473,
							longitude: -122.408997,
							map_links: {
								provider: "google_maps",
								url: "https://www.google.com/maps/search/?api=1&query=Sears+Fine+Food&center=37.788473,-122.408997",
								google_maps:
									"https://www.google.com/maps/search/?api=1&query=Sears+Fine+Food&center=37.788473,-122.408997",
							},
						},
						{
							label: "Surisan",
							latitude: 37.80895,
							longitude: -122.41576,
							map_links: {
								provider: "google_maps",
								url: "https://www.google.com/maps/search/?api=1&query=Surisan&center=37.80895,-122.41576",
								google_maps: "https://www.google.com/maps/search/?api=1&query=Surisan&center=37.80895,-122.41576",
							},
						},
					],
				},
			},
		});

		const card = page.locator(`#tool-${toolCallId}`);
		await expect(card).toBeVisible();
		await expect(card.locator("img.map-service-icon")).toHaveCount(0);
		await expect(card.locator('a:has-text("Sears Fine Food")')).toHaveCount(1);
		await expect(card.locator('a:has-text("Surisan")')).toHaveCount(1);
		await expect(card.locator('a[title="Open \\"Sears Fine Food\\" in maps"]')).toHaveCount(1);
		await expect(card.locator('a[title="Open \\"Surisan\\" in maps"]')).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("thinking text is preserved as reasoning disclosure when tool call follows", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);

		await expectRpcOk(page, "chat.clear", {});

		// 1. thinking indicator appears
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { sessionKey: "main", state: "thinking", runId: "run-think-tool" },
		});
		await expect(page.locator("#thinkingIndicator")).toBeVisible();

		// 2. thinking text arrives
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "thinking_text",
				runId: "run-think-tool",
				text: "I need to search the web for recent news",
			},
		});
		await expect(page.locator("#thinkingIndicator .thinking-text")).toContainText("I need to search the web");

		// 3. thinking_done — indicator should NOT be removed yet
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { sessionKey: "main", state: "thinking_done", runId: "run-think-tool" },
		});
		await expect(page.locator("#thinkingIndicator")).toBeVisible();

		// 4. tool_call_start — thinking text is preserved as disclosure, indicator removed
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_start",
				runId: "run-think-tool",
				toolCallId: "tc-web-search-1",
				toolName: "web_search",
				arguments: { query: "top news today" },
			},
		});
		await expect(page.locator("#thinkingIndicator")).toHaveCount(0);
		// The reasoning shows just before the tool card, outside it
		const toolCard = page.locator("#tool-run-think-tool-tc-web-search-1");
		await expect(toolCard).toBeVisible();
		await expect(toolCard.getByTestId("reasoning")).toHaveCount(0);
		const reasoning = page.locator("[data-testid=reasoning]:has(+ #tool-run-think-tool-tc-web-search-1)");
		await expect(reasoning).toBeVisible();
		await expect(reasoning).toContainText("I need to search the web for recent news");

		// 5. final with same reasoning should NOT duplicate the disclosure
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				text: "Here are the top news stories.",
				messageIndex: 999998,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "text",
				reasoning: "I need to search the web for recent news",
			},
		});
		// Only one reasoning disclosure should exist (the preserved one, not a duplicate)
		await expect(page.getByTestId("reasoning")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("whitespace-only streamed assistant bubble is removed once tool call starts/finalizes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "chat.clear", {});

		// Simulate an assistant stream that emits only whitespace before deciding to call a tool.
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "delta",
				runId: "run-whitespace-tool",
				text: " \n\t ",
			},
		});
		await expect(page.locator("#messages .msg.assistant")).toHaveCount(0);

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "tool_call_start",
				runId: "run-whitespace-tool",
				toolCallId: "tc-empty-1",
				toolName: "exec",
				arguments: { command: "echo $FOO" },
			},
		});

		const toolCard = page.locator("#tool-run-whitespace-tool-tc-empty-1");
		await expect(toolCard).toBeVisible();
		await expect(page.locator("#messages .msg.assistant")).toHaveCount(0);

		// Final text is also whitespace-only. No empty assistant bubble should be left behind.
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				runId: "run-whitespace-tool",
				text: "\n  \t",
				messageIndex: 999997,
				model: "test-model",
				provider: "test-provider",
				replyMedium: "text",
			},
		});

		await expect(page.locator("#messages .msg.assistant")).toHaveCount(0);
		// The footer of the turn is under the card, with the same row as under a reply.
		await expect(page.locator("#messages .msg-footer > .msg-model-footer")).toBeVisible();
		await expect(toolCard.locator(".msg-model-footer")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("auth.credentials_changed event redirects through /login", async ({ page }) => {
		await page.goto("/chats/main");
		await waitForWsConnected(page);

		var loginNavigation = page.waitForRequest(
			(request) => request.isNavigationRequest() && new URL(request.url()).pathname === "/login",
			{ timeout: 10_000 },
		);

		// Inject the auth.credentials_changed event via system-event RPC.
		await sendRpcFromPage(page, "system-event", {
			event: "auth.credentials_changed",
			payload: { reason: "test_disconnect" },
		});

		// The event handler should trigger a navigation to /login.
		await loginNavigation;

		// In local no-password mode, /login immediately routes back to chat.
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/(?:login|chats\/.+)$/);
	});

	test("UNAUTHORIZED redirect guard resets after auth sync completes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await page.addInitScript(() => {
			const originalFetch = window.fetch.bind(window);
			window.fetch = (...args) => {
				const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
				if (url.endsWith("/api/auth/status")) {
					return Promise.resolve(
						new Response(
							JSON.stringify({
								authenticated: false,
								setup_required: false,
								auth_disabled: false,
								localhost_only: false,
								has_password: true,
								has_passkeys: false,
							}),
							{
								status: 200,
								headers: { "Content-Type": "application/json" },
							},
						),
					);
				}
				return originalFetch(...args);
			};
		});

		await page.goto("/login");
		await page.waitForLoadState("domcontentloaded");

		const counts = await page.evaluate(async () => {
			const loginScript = document.querySelector('script[type="module"][src*="js/login-app.js"]');
			if (!loginScript) throw new Error("login module script not found");

			const loginUrl = new URL(loginScript.src, window.location.origin);
			const prefix = loginUrl.href.slice(0, loginUrl.href.length - "js/login-app.js".length);

			class FakeWebSocket {
				constructor(url) {
					this.url = url;
					this.sent = [];
					FakeWebSocket.instance = this;
				}

				send(data) {
					this.sent.push(JSON.parse(data));
				}

				close() {
					// Fake WebSocket used only for unit-style module testing.
				}
			}

			const originalWebSocket = window.WebSocket;
			window.WebSocket = FakeWebSocket;
			window.__authChangedEvents = 0;
			window.addEventListener("antre:auth-status-changed", () => {
				window.__authChangedEvents += 1;
			});

			try {
				const wsModule = await import(`${prefix}js/ws-connect.js?e2e=${Date.now()}`);
				wsModule.connectWs({});

				const ws = FakeWebSocket.instance;
				if (!ws) throw new Error("fake websocket was not created");
				ws.onopen();

				const connectFrame = ws.sent.find((frame) => frame.method === "connect");
				if (!connectFrame) throw new Error("connect frame was not sent");

				ws.onmessage({
					data: JSON.stringify({
						type: "res",
						id: connectFrame.id,
						ok: true,
						payload: { type: "hello-ok" },
					}),
				});

				const unauthorizedFrame = JSON.stringify({
					type: "res",
					id: "unauthorized-1",
					ok: false,
					error: { code: "UNAUTHORIZED", message: "expired" },
				});

				ws.onmessage({ data: unauthorizedFrame });
				const afterFirst = window.__authChangedEvents;

				ws.onmessage({ data: unauthorizedFrame });
				const afterBurst = window.__authChangedEvents;

				window.dispatchEvent(new CustomEvent("antre:auth-status-sync-complete"));

				ws.onmessage({ data: unauthorizedFrame });
				return {
					afterFirst,
					afterBurst,
					afterReset: window.__authChangedEvents,
				};
			} finally {
				window.WebSocket = originalWebSocket;
			}
		});

		expect(counts).toEqual({
			afterFirst: 1,
			afterBurst: 1,
			afterReset: 2,
		});
		expect(pageErrors).toEqual([]);
	});
});
