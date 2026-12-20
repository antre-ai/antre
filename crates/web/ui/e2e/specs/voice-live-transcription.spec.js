// E2E tests: a voice note from the mic button is transcribed into the
// composer (live over /api/stt/ws, or the clip through stt.transcribe), sent
// only when the user sends it, with the recording attached on request, and
// can be cancelled while recording or transcribing.

const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

const UPLOAD_FILENAME = "voice-live-test.webm";

// A microphone that plays a tone, so MediaRecorder and the capture worklet
// both receive real audio without a physical device.
async function fakeMicrophone(page) {
	await page.addInitScript(() => {
		navigator.mediaDevices.getUserMedia = async () => {
			const context = new AudioContext();
			const oscillator = context.createOscillator();
			const destination = context.createMediaStreamDestination();
			const loudness = context.createGain();
			window.__stopSpeaking = () => {
				loudness.gain.value = 0;
			};
			oscillator.connect(loudness).connect(destination);
			oscillator.start();
			await context.resume().catch(() => undefined);
			return destination.stream;
		};
	});
}

// Answer the voice RPCs locally and record chat.send; everything else goes to
// the real gateway.
async function mockVoiceRpc(page) {
	await page.evaluate(async () => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		if (!appScript) throw new Error("app module script not found");
		const appUrl = new URL(appScript.src, window.location.origin);
		const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
		const state = await import(`${prefix}js/state.js`);
		// Let the page's own voice status check finish first, so its real
		// answer cannot override the mocked one.
		while (Object.keys(state.pending || {}).length > 0) {
			await new Promise((nextFrame) => requestAnimationFrame(nextFrame));
		}
		const ws = state.ws;
		if (!ws) throw new Error("websocket unavailable");
		const realSend = ws.send.bind(ws);
		window.__chatSends = [];
		window.__sttRequests = [];
		window.__sttText = "hello from clip";

		function resolve(id, payload) {
			const resolver = state.pending?.[id];
			if (typeof resolver !== "function") return;
			delete state.pending[id];
			resolver({ ok: true, payload });
		}

		ws.send = (raw) => {
			const req = JSON.parse(raw || "{}");
			if (req.method === "voice.providers.all") {
				resolve(req.id, {
					stt: [{ id: "whisper", name: "OpenAI Whisper", type: "stt", available: true, enabled: true }],
					tts: [],
				});
				return;
			}
			if (req.method === "stt.status") {
				resolve(req.id, {
					enabled: true,
					configured: true,
					provider: "whisper",
					streaming: { available: true, provider: "whisper", model: "mock-live" },
				});
				return;
			}
			if (req.method === "stt.transcribe") {
				window.__sttRequests.push(req.params || {});
				if (window.__holdStt) window.__heldStt = () => resolve(req.id, { text: window.__sttText });
				else resolve(req.id, { text: window.__sttText });
				return;
			}
			if (req.method === "chat.send") {
				window.__chatSends.push(req.params || {});
				resolve(req.id, { ok: true });
				return;
			}
			realSend(raw);
		};
		window.dispatchEvent(new Event("voice-config-changed"));
	});
}

async function mockUpload(page, transcriptionText) {
	const uploads = [];
	await page.route("**/api/sessions/*/upload*", async (route) => {
		const url = new URL(route.request().url());
		const transcribe = url.searchParams.get("transcribe") === "true";
		uploads.push({ transcribe });
		const body = { ok: true, filename: UPLOAD_FILENAME };
		if (transcribe) body.transcription = { text: transcriptionText };
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
	});
	return uploads;
}

async function openChatWithMic(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await mockVoiceRpc(page);
	const mic = micButton(page);
	await expect(mic).toBeVisible();
	await expect(mic).toHaveAccessibleDescription("Click to start recording");
	await expect(mic).toBeEnabled();
	return mic;
}

// MediaRecorder needs about a second of audio for a clip the UI will upload.
async function keepRecording(page, ms) {
	await expect(page.locator("#micBtn")).toHaveAttribute("aria-pressed", "true");
	const started = Date.now();
	await expect.poll(() => Date.now() - started, { intervals: [100] }).toBeGreaterThan(ms);
}

function chatSends(page) {
	return page.evaluate(() => window.__chatSends);
}

function composer(page) {
	return page.getByRole("textbox", { name: "Message box" });
}

/** The dictation button keeps one accessible name; its description tells the state. */
function micButton(page) {
	return page.getByRole("button", { name: "Voice input", exact: true });
}

async function stopButton(page) {
	const mic = micButton(page);
	await expect(mic).toHaveAccessibleDescription("Click to stop and transcribe");
	return mic;
}

/** A stream that says "hello from" while recording and "hello from live" at the end. */
async function liveStream(page) {
	const stream = { audioFrames: 0, stopped: false };
	await page.routeWebSocket("**/api/stt/ws", (ws) => {
		ws.onMessage((message) => {
			if (typeof message !== "string") {
				stream.audioFrames += 1;
				return;
			}
			const parsed = JSON.parse(message);
			if (parsed.type === "start") {
				ws.send(JSON.stringify({ type: "ready", provider: "whisper", model: "mock-live", sampleRate: 16000 }));
				ws.send(JSON.stringify({ type: "partial", segment: "s1", text: "hello from" }));
			} else if (parsed.type === "stop") {
				stream.stopped = true;
				ws.send(JSON.stringify({ type: "final", segment: "s1", text: "hello from live" }));
				ws.send(JSON.stringify({ type: "done", text: "hello from live" }));
			}
		});
	});
	return stream;
}

async function noLiveStream(page) {
	await page.routeWebSocket("**/api/stt/ws", (ws) => {
		ws.onMessage((message) => {
			if (typeof message === "string" && JSON.parse(message).type === "start") {
				ws.send(
					JSON.stringify({ type: "error", code: "provider_unavailable", message: "provider down", fallback: true }),
				);
				ws.close();
			}
		});
	});
}

/** The texts alone: the box of an element that holds one is taller than its line. */
function linesOfText(element) {
	const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	const bottoms = new Set();
	while (walker.nextNode()) {
		range.selectNodeContents(walker.currentNode);
		for (const rect of range.getClientRects()) if (rect.width > 0) bottoms.add(Math.round(rect.bottom));
	}
	return bottoms.size;
}

test.describe("Voice notes in the composer", () => {
	test("live text streams into the composer and is only sent with the send button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const stream = await liveStream(page);
		await fakeMicrophone(page);
		const uploads = await mockUpload(page, "unused clip transcript");

		const mic = await openChatWithMic(page);
		await composer(page).fill("Note:");
		await mic.click();
		await expect(composer(page)).toHaveValue("Note: hello from");
		await expect.poll(() => stream.audioFrames).toBeGreaterThan(0);
		await keepRecording(page, 1500);

		// The recording button pulses, so Playwright never sees it as stable for a
		// click; Enter goes through the same handler.
		await (await stopButton(page)).press("Enter");

		await expect(composer(page)).toHaveValue("Note: hello from live");
		await expect(page.getByText("Transcribed: edit, then send", { exact: true })).toBeVisible();
		expect(stream.stopped).toBe(true);
		expect(await chatSends(page)).toHaveLength(0);

		await composer(page).fill("Note: hello from the live test");
		await composer(page).press("Enter");

		await expect.poll(() => chatSends(page)).toHaveLength(1);
		const [sent] = await chatSends(page);
		expect(sent.text).toBe("Note: hello from the live test");
		expect(sent._audio_filename).toBeUndefined();
		expect(sent._input_medium).toBeUndefined();
		expect(uploads).toEqual([]);
		await expect(page.getByRole("group", { name: "Voice note", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("on a phone a transcribed note keeps each of its texts on one line", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await liveStream(page);
		await fakeMicrophone(page);
		await mockUpload(page, "unused clip transcript");
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await mockVoiceRpc(page);
		const mic = page.getByRole("button", { name: "Dictée", exact: true });
		await expect(mic).toHaveAttribute("data-setup", "");
		await mic.click();
		await keepRecording(page, 1500);
		await mic.press("Enter");
		await expect(page.locator("#chatInput")).toHaveValue("hello from live");

		const note = page.getByRole("group", { name: "Note vocale", exact: true });
		const parts = [
			note.getByRole("status"),
			note.getByText("Joindre l’audio", { exact: true }),
			note.getByRole("button", { name: "Abandonner l’audio", exact: true }),
		];
		await expect(parts[0]).toHaveText("Transcrit\u00a0: modifiez, puis envoyez", { useInnerText: true });
		for (const part of parts) {
			await expect(part).toBeInViewport({ ratio: 1 });
			expect(await part.evaluate(linesOfText)).toBe(1);
		}
		expect(pageErrors).toEqual([]);
	});

	test("the note follows a change of language while it is recorded", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await noLiveStream(page);
		await fakeMicrophone(page);
		const mic = await openChatWithMic(page);
		await mic.click();
		const note = page.getByRole("group", { name: "Voice note", exact: true });
		await expect(note.getByRole("status")).toHaveText("Recording");
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		const french = page.getByRole("group", { name: "Note vocale", exact: true });
		await expect(french.getByRole("status")).toHaveText("Enregistrement");
		await french.getByRole("button", { name: "Annuler", exact: true }).click();
		await expect(french).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a clip is transcribed into the composer and its recording attached on request", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await noLiveStream(page);
		await fakeMicrophone(page);
		const uploads = await mockUpload(page, "unused");

		const mic = await openChatWithMic(page);
		await mic.click();
		await expect(await stopButton(page)).toBeVisible();
		await keepRecording(page, 1500);
		await (await stopButton(page)).press("Enter");

		await expect(composer(page)).toHaveValue("hello from clip");
		const requests = await page.evaluate(() => window.__sttRequests);
		expect(requests).toHaveLength(1);
		expect(requests[0].format).toBe("webm");
		expect(uploads).toEqual([]);

		await page.getByRole("checkbox", { name: "Attach the recording", exact: true }).check();
		await page.getByRole("button", { name: "Send", exact: true }).click();

		await expect.poll(() => chatSends(page)).toHaveLength(1);
		const [sent] = await chatSends(page);
		expect(sent).toMatchObject({
			text: "hello from clip",
			_input_medium: "voice",
			_audio_filename: UPLOAD_FILENAME,
			_stt_provider: "whisper",
		});
		expect(uploads).toEqual([{ transcribe: false }]);
		expect(pageErrors).toEqual([]);
	});

	test("Esc while recording discards the note and restores the composer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await liveStream(page);
		await fakeMicrophone(page);
		const uploads = await mockUpload(page, "unused");

		const mic = await openChatWithMic(page);
		await composer(page).fill("my draft");
		await mic.click();
		await expect(composer(page)).toHaveValue("my draft hello from");
		const note = page.locator("#chatComposer").getByRole("group", { name: "Voice note", exact: true });
		await expect(note.getByRole("status")).toHaveText("Recording");
		// How long it has been recording, above the text it goes to.
		const time = page.locator("#chatComposer").getByText(/^\d+s$/);
		await expect(time).toBeVisible();
		expect((await time.boundingBox()).y).toBeLessThan((await composer(page).boundingBox()).y);
		await page.keyboard.press("Escape");

		await expect(composer(page)).toHaveValue("my draft");
		await expect(page.getByRole("group", { name: "Voice note", exact: true })).toHaveCount(0);
		await expect(micButton(page)).toHaveAccessibleDescription("Click to start recording");
		expect(await chatSends(page)).toHaveLength(0);
		expect(await page.evaluate(() => window.__sttRequests)).toHaveLength(0);
		expect(uploads).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("Cancel while transcribing discards the note and ignores the late transcript", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await noLiveStream(page);
		await fakeMicrophone(page);
		await mockUpload(page, "unused");

		const mic = await openChatWithMic(page);
		await page.evaluate(() => {
			window.__holdStt = true;
		});
		await composer(page).fill("keep me");
		await mic.click();
		await keepRecording(page, 1500);
		await (await stopButton(page)).press("Enter");

		await expect(page.getByText(/^Transcribing into the message/)).toBeVisible();
		await expect.poll(() => page.evaluate(() => typeof window.__heldStt)).toBe("function");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(composer(page)).toHaveValue("keep me");
		await expect(micButton(page)).toHaveAccessibleDescription("Click to start recording");

		await page.evaluate(() => window.__heldStt());
		// Let the late reply's continuation run before checking it changed nothing.
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done())));
		await expect(composer(page)).toHaveValue("keep me");
		await expect(page.getByRole("group", { name: "Voice note", exact: true })).toHaveCount(0);
		expect(await chatSends(page)).toHaveLength(0);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("A hands-free conversation", () => {
	/** Opens the conversation with `start`, and speaks for a second. */
	async function speak(page, start) {
		await start.click();
		await expect(page.locator('.voice-button[data-hears="true"]')).toBeVisible();
		const heard = Date.now();
		await expect.poll(() => Date.now() - heard, { intervals: [100] }).toBeGreaterThan(1000);
	}

	test("what is said goes to the session where one began to speak", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await fakeMicrophone(page);
		const uploads = [];
		await page.route("**/api/sessions/*/upload*", async (route) => {
			uploads.push(new URL(route.request().url()).pathname);
			await route.fulfill({ json: { ok: true, filename: UPLOAD_FILENAME, transcription: { text: "said in main" } } });
		});
		await openChatWithMic(page);
		const start = page.getByRole("button", { name: "Hands-free conversation", exact: true });
		await speak(page, start);
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("session:other"));
		await page.evaluate(() => window.__stopSpeaking());
		await expect.poll(() => chatSends(page)).toHaveLength(1);
		expect((await chatSends(page))[0]).toMatchObject({ _session_key: "main", text: "said in main" });
		expect(uploads).toEqual(["/api/sessions/main/upload"]);
		await expect(page.locator("#messages").getByText("said in main", { exact: true })).toHaveCount(0);
		await start.press("Enter");
		await expect(start).toHaveAttribute("aria-pressed", "false");
		expect(pageErrors).toEqual([]);
	});

	for (const [what, answer, said] of [
		[
			"the page of a proxy while Antre restarts",
			{ status: 502, contentType: "text/html", body: "<html>\r\n<h1>502 Bad Gateway</h1>\r\n</html>" },
			"Could not upload the recording: Antre does not answer. Check that it is running.",
		],
		[
			"a page that is not an answer",
			{ status: 200, contentType: "text/html", body: "<html>\r\n<h1>Log in</h1>\r\n</html>" },
			/^Could not upload the recording: (?!.*token)/,
		],
		[
			"a provider that fails",
			{ json: { ok: true, filename: UPLOAD_FILENAME, transcriptionError: "the provider is down" } },
			"Could not transcribe the recording: the provider is down",
		],
	]) {
		test(`says in words that nothing was sent: ${what}`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await fakeMicrophone(page);
			await page.route("**/api/sessions/*/upload*", (route) => route.fulfill(answer));
			await openChatWithMic(page);
			const start = page.getByRole("button", { name: "Hands-free conversation", exact: true });
			await speak(page, start);
			await page.evaluate(() => window.__stopSpeaking());
			await expect(page.getByTestId("toast").getByText(said)).toBeVisible();
			expect(await chatSends(page)).toEqual([]);
			await start.press("Enter");
			await expect(start).toHaveAttribute("aria-pressed", "false");
			expect(pageErrors).toEqual([]);
		});
	}
});
