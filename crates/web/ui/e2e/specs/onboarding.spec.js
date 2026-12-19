const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

const LLM_STEP_HEADING = /^(Add LLMs|Add providers)$/;

function onboardingCard(page) {
	return page.getByTestId("onboarding-card");
}

/** The row of a provider, with the form it opens. */
function providerRow(page, name) {
	return onboardingCard(page)
		.getByRole("listitem")
		.filter({ has: page.getByText(name, { exact: true }) })
		.first();
}

async function stepNames(page) {
	const names = await page.getByRole("list", { name: "Setup steps" }).getByRole("listitem").allInnerTexts();
	// A step reads "3\nLLM": its number or its check mark, then its name.
	return names.map((text) => text.trim().split("\n").pop());
}

function isVisible(locator) {
	return locator.isVisible().catch(() => false);
}

async function clickFirstVisibleButton(page, roleQuery) {
	const buttons = onboardingCard(page).getByRole("button", roleQuery);
	const count = await buttons.count();
	for (let i = 0; i < count; i++) {
		const button = buttons.nth(i);
		if (!(await isVisible(button))) continue;
		await button.click();
		return true;
	}
	return false;
}

async function waitForOnboardingStepLoaded(page) {
	await expect(onboardingCard(page)).toBeVisible();
	await expect(page.getByText("Loading…")).toHaveCount(0, { timeout: 10_000 });
	await expect(page.getByText("Scanning OpenClaw installation…", { exact: true })).not.toBeVisible({
		timeout: 10_000,
	});
	await expect(page.getByText("Checking voice providers…", { exact: true })).not.toBeVisible({
		timeout: 10_000,
	});
	await expect(page.getByText("Loading LLMs…", { exact: true })).not.toBeVisible({
		timeout: 10_000,
	});
	await expect(page.getByText("Loading summary…", { exact: true })).not.toBeVisible({
		timeout: 10_000,
	});
}

async function waitForOnboardingWsOpen(page) {
	await expect
		.poll(() => page.evaluate(() => window.__antre_state?.ws?.readyState === WebSocket.OPEN).catch(() => false))
		.toBe(true);
}

async function visibleOnboardingHeadingText(page) {
	const headings = onboardingCard(page).getByRole("heading", { level: 2 });
	const count = await headings.count();
	for (let i = 0; i < count; i++) {
		const heading = headings.nth(i);
		if (!(await isVisible(heading))) continue;
		const text = (await heading.textContent())?.trim();
		if (text) return text;
	}
	return null;
}

async function waitForOnboardingHeadingAdvance(page, previousHeading) {
	if (!previousHeading) return true;
	try {
		await expect.poll(() => visibleOnboardingHeadingText(page), { timeout: 10_000 }).not.toBe(previousHeading);
		return true;
	} catch {
		return false;
	}
}

async function waitForLlmStepReady(page) {
	const llmLoading = page.getByText("Loading LLMs…", { exact: true });
	if (await isVisible(llmLoading)) {
		await expect(llmLoading).not.toBeVisible({ timeout: 10_000 });
	}

	const llmHeading = page.getByRole("heading", { name: LLM_STEP_HEADING });
	await expect(llmHeading).toBeVisible({ timeout: 10_000 });
}

async function waitForStepToDisappear(locator) {
	await expect.poll(() => isVisible(locator), { timeout: 10_000 }).toBeFalsy();
}

async function maybeSkipAuth(page) {
	const authHeading = page.getByRole("heading", { name: "Secure your instance", exact: true });
	if (!(await isVisible(authHeading))) return false;

	const clicked = await clickFirstVisibleButton(page, { name: /skip/i });
	expect(clicked).toBeTruthy();
	await waitForOnboardingStepLoaded(page);
	await waitForStepToDisappear(authHeading);
	return true;
}

async function maybeCompleteIdentity(page) {
	const identityHeading = page.getByRole("heading", { name: "Set up your identity", exact: true });
	if (!(await isVisible(identityHeading))) return false;

	const userNameInput = page.getByPlaceholder("e.g. Alice");
	if (!(await isVisible(userNameInput))) return false;
	try {
		await userNameInput.fill("E2E User");
	} catch (error) {
		const llmHeading = page.getByRole("heading", { name: LLM_STEP_HEADING });
		if (await isVisible(llmHeading)) return false;
		throw error;
	}

	const agentNameInput = page.getByPlaceholder("e.g. Rex");
	if ((await agentNameInput.count()) > 0 && (await isVisible(agentNameInput))) {
		await agentNameInput.fill("E2E Bot");
	}

	await page.getByRole("button", { name: "Continue", exact: true }).click();
	await waitForOnboardingStepLoaded(page);
	await waitForStepToDisappear(identityHeading);
	return true;
}

async function maybeSkipOpenClawImport(page) {
	const importHeading = page.getByRole("heading", { name: /^Import (from OpenClaw|your data)$/ });
	if (!(await isVisible(importHeading))) return false;
	const headingBefore = await visibleOnboardingHeadingText(page);

	const card = onboardingCard(page);
	const skipForNow = card.getByText("Skip for now", { exact: true });
	const skipButton = card.getByRole("button", { name: "Skip", exact: true });
	const continueButton = card.getByRole("button", { name: "Continue", exact: true });

	await expect
		.poll(
			async () => {
				return (await isVisible(skipForNow)) || (await isVisible(skipButton)) || (await isVisible(continueButton));
			},
			{ timeout: 10_000 },
		)
		.toBeTruthy();

	if (await isVisible(skipForNow)) {
		await skipForNow.click();
	} else if (await isVisible(skipButton)) {
		await skipButton.click();
	} else if (await isVisible(continueButton)) {
		await continueButton.click();
	} else {
		return false;
	}
	await waitForOnboardingStepLoaded(page);
	if (await waitForOnboardingHeadingAdvance(page, headingBefore)) return true;

	await expect
		.poll(
			async () => {
				if (await isVisible(importHeading)) return "import";
				const heading = await visibleOnboardingHeadingText(page);
				if (heading) return heading;
				const loadingLlms = page.getByText("Loading LLMs…", { exact: true });
				if (await isVisible(loadingLlms)) return "loading-llm";
				return "transitioning";
			},
			{ timeout: 10_000 },
		)
		.not.toBe("import");
	return true;
}

async function maybeWaitForLlmLoading(page) {
	const loadingLlms = page.getByText("Loading LLMs…", { exact: true });
	if (!(await isVisible(loadingLlms))) return false;
	await expect(loadingLlms).toHaveCount(0, { timeout: 10_000 });
	return true;
}

async function moveToLlmStep(page) {
	const llmHeading = page.getByRole("heading", { name: LLM_STEP_HEADING });
	// Onboarding step order can vary by environment, and the OpenClaw import step
	// is populated asynchronously after the card first appears. Keep polling until
	// a real pre-LLM step is visible and can advance.
	for (let i = 0; i < 40; i++) {
		await waitForOnboardingStepLoaded(page);
		if (await isVisible(llmHeading)) {
			await waitForLlmStepReady(page);
			return true;
		}
		if (await maybeWaitForLlmLoading(page)) {
			await waitForLlmStepReady(page);
			return true;
		}

		if (await maybeSkipOpenClawImport(page)) continue;
		if (await maybeSkipAuth(page)) continue;
		if (await maybeCompleteIdentity(page)) continue;

		const backBtn = page.getByRole("button", { name: "Back", exact: true }).first();
		if (await isVisible(backBtn)) {
			await backBtn.click();
			continue;
		}

		// Wait for a step transition instead of a fixed delay
		await waitForOnboardingStepLoaded(page);
	}
	await waitForLlmStepReady(page);
	return true;
}

async function moveToVoiceStep(page) {
	const reachedLlm = await moveToLlmStep(page);
	if (!reachedLlm) return false;

	const voiceHeading = page.getByRole("heading", { name: "Voice (optional)", exact: true });
	if (await isVisible(voiceHeading)) return true;

	const skipped = await clickFirstVisibleButton(page, { name: "Skip for now", exact: true });
	if (!skipped) return false;

	// Voice step may not exist in the current onboarding flow — return false
	// gracefully instead of throwing when the heading never appears.
	for (let i = 0; i < 20; i++) {
		if (await isVisible(voiceHeading)) return true;
		await page.waitForTimeout(500);
	}
	return false;
}

async function moveToChannelStep(page) {
	const channelHeading = page.getByRole("heading", { name: "Connect a channel", exact: true });
	for (let i = 0; i < 50; i++) {
		await waitForOnboardingStepLoaded(page);
		if (await isVisible(channelHeading)) return true;
		if (await maybeSkipOpenClawImport(page)) continue;
		if (await maybeSkipAuth(page)) continue;
		if (await maybeCompleteIdentity(page)) continue;
		if (await advanceVisibleOnboardingStep(page)) continue;
		break;
	}

	return isVisible(channelHeading);
}

async function advanceVisibleOnboardingStep(page) {
	if (await clickFirstVisibleButton(page, { name: "Skip for now", exact: true })) return true;
	return clickFirstVisibleButton(page, { name: "Continue", exact: true });
}

async function moveToSummaryStep(page) {
	const summaryHeading = page.getByRole("heading", { name: "Setup summary", exact: true });
	for (let i = 0; i < 50; i++) {
		await waitForOnboardingStepLoaded(page);
		if (await isVisible(summaryHeading)) return true;

		if (await maybeSkipOpenClawImport(page)) continue;
		if (await maybeSkipAuth(page)) continue;
		if (await maybeCompleteIdentity(page)) continue;
		if (await advanceVisibleOnboardingStep(page)) continue;
		break;
	}
	return isVisible(summaryHeading);
}

async function mockOnboardingExternalAgents(page, agents) {
	await page.addInitScript((externalAgentsListPayload) => {
		if (window.__onboardingExternalAgentE2EPatched) return;
		window.__onboardingExternalAgentE2EPatched = true;
		const originalSend = WebSocket.prototype.send;

		function respond(socket, id, payload) {
			queueMicrotask(() => {
				const event = new MessageEvent("message", {
					data: JSON.stringify({ type: "res", id, ok: true, payload }),
				});
				if (typeof socket.onmessage === "function") socket.onmessage(event);
			});
		}

		WebSocket.prototype.send = function (payload) {
			try {
				const parsed = JSON.parse(payload);
				if (parsed?.method === "external_agents.list") {
					respond(this, parsed.id, externalAgentsListPayload);
					return;
				}
			} catch {
				// Let non-JSON WebSocket traffic pass through unchanged.
			}
			return originalSend.call(this, payload);
		};
	}, agents);
}

async function moveToRemoteAccessStep(page) {
	const reachedLlm = await moveToLlmStep(page);
	if (!reachedLlm) return false;

	const remoteHeading = page.getByRole("heading", { name: "Remote access", exact: true });
	if (await isVisible(remoteHeading)) return true;

	await expect
		.poll(
			async () => {
				if (await isVisible(remoteHeading)) return true;
				await advanceVisibleOnboardingStep(page);
				return false;
			},
			{ timeout: 60_000, intervals: [1000] },
		)
		.toBeTruthy();

	return isVisible(remoteHeading);
}

async function moveToIdentityStep(page) {
	await waitForOnboardingStepLoaded(page);

	const identityHeading = page.getByRole("heading", {
		name: "Set up your identity",
		exact: true,
	});
	if (await isVisible(identityHeading)) return { reached: true, blockedByAuth: false };

	const authHeading = page.getByRole("heading", {
		name: "Secure your instance",
		exact: true,
	});
	if (await isVisible(authHeading)) {
		const authSkippable = await clickFirstVisibleButton(page, { name: "Skip for now", exact: true });
		if (!authSkippable) return { reached: false, blockedByAuth: true };
	}

	for (let i = 0; i < 6; i++) {
		if (await isVisible(identityHeading)) return { reached: true, blockedByAuth: false };

		if (await clickFirstVisibleButton(page, { name: /skip/i })) continue;
		if (await clickFirstVisibleButton(page, { name: /continue/i })) continue;
		break;
	}

	return { reached: await isVisible(identityHeading), blockedByAuth: false };
}

function horizontalOverflowPx(page) {
	return page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
}

/** The font size of each text field on screen; iOS zooms into those under 16px. */
function onboardingInputFontSizesPx(page) {
	return onboardingCard(page).evaluate((card) =>
		Array.from(card.querySelectorAll("input:not([type='checkbox'], [type='radio']), select, textarea"))
			.filter((field) => field.checkVisibility())
			.map((field) => Number.parseFloat(window.getComputedStyle(field).fontSize)),
	);
}

/**
 * Onboarding tests run against a server started WITHOUT seeded
 * IDENTITY.md and USER.md, so the app enters onboarding mode.
 * These use the "onboarding" Playwright project which points at
 * a separate gateway instance on port 18790.
 */
test.describe("Onboarding wizard", () => {
	test.describe.configure({ mode: "serial" });

	test("onboarding gon includes voice_enabled flag", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");

		await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toMatch(/^\/(?:onboarding|chats\/.+)$/);

		const pathname = new URL(page.url()).pathname;
		if (/^\/chats\//.test(pathname)) {
			expect(pageErrors).toEqual([]);
			return;
		}

		const voiceEnabledType = await page.evaluate(() => typeof window.__ANTRE__?.voice_enabled);
		expect(voiceEnabledType).toBe("boolean");
		expect(pageErrors).toEqual([]);
	});

	test("redirects to /onboarding on first run", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/");

		await expect(page).toHaveURL(/\/onboarding/, { timeout: 15_000 });
		expect(pageErrors).toEqual([]);
	});

	test("server started footer timestamp is hydrated", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");

		await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toMatch(/^\/(?:onboarding|chats\/.+)$/);
		if (/^\/chats\//.test(new URL(page.url()).pathname)) {
			expect(pageErrors).toEqual([]);
			return;
		}

		const startedTime = onboardingCard(page).locator("time[data-epoch-ms]").first();
		await expect(startedTime).toBeVisible();
		await expect.poll(async () => ((await startedTime.textContent()) || "").trim(), { timeout: 10_000 }).not.toBe("");
		await expect(onboardingCard(page)).toContainText(/Version \d/);

		expect(pageErrors).toEqual([]);
	});

	test("brand header and wizard fit a phone screen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const brand = page.getByTestId("entry-brand");
		await expect(brand.locator("svg")).toBeVisible();
		await expect(brand.getByText(/Nothing leaves this machine/)).toBeVisible();
		const card = onboardingCard(page);
		await expect(card).toBeVisible();
		const box = await card.boundingBox();
		expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		expect(overflow).toBeLessThanOrEqual(0);
		expect(pageErrors).toEqual([]);
	});

	test("step indicator shows first step", async ({ page }) => {
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const steps = page.getByRole("list", { name: "Setup steps" }).getByRole("listitem");
		await expect(steps.first()).toHaveAttribute("aria-current", "step");
		await expect(steps.and(page.locator("[aria-current]"))).toHaveCount(1);
		const [firstStep] = await stepNames(page);
		expect(["Security", "Import", "LLM"]).toContain(firstStep);
	});

	test("step indicator orders Import before LLM when import is available", async ({ page }) => {
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const labels = await stepNames(page);
		const importIdx = labels.indexOf("Import");
		const llmIdx = labels.indexOf("LLM");
		if (importIdx === -1 || llmIdx === -1) {
			test.skip(true, "OpenClaw import is not available in this onboarding run");
		}

		expect(importIdx).toBeLessThan(llmIdx);
	});

	test("step indicator orders Remote access before Channel", async ({ page }) => {
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const labels = await stepNames(page);
		const remoteAccessIdx = labels.indexOf("Remote access");
		const channelIdx = labels.indexOf("Channel");

		expect(remoteAccessIdx).toBeGreaterThan(-1);
		expect(channelIdx).toBeGreaterThan(-1);
		expect(remoteAccessIdx).toBeLessThan(channelIdx);
	});

	test("remote access step shows all connector tabs", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/auth/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ auth_disabled: false, has_password: true }),
			});
		});
		await page.route("**/api/tailscale/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ installed: true, mode: "off", tailscale_up: true }),
			});
		});
		await page.route("**/api/ngrok/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ enabled: true, public_url: "https://team-gateway.ngrok.app" }),
			});
		});
		await page.route("**/api/netbird/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ installed: true, mode: "serve", netbird_up: true, url: "https://100.80.0.10:8443" }),
			});
		});
		await page.route("**/api/cloudflare-tunnel/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					enabled: true,
					hostname: "antre.example.com",
					public_url: "https://antre.example.com",
					token_source: "config",
				}),
			});
		});

		await page.goto("/onboarding");
		expect(await moveToRemoteAccessStep(page)).toBeTruthy();
		await expect(page.getByRole("tab", { name: /Tailscale/ })).toBeVisible();
		await expect(page.getByRole("tab", { name: /ngrok/ })).toBeVisible();
		await expect(page.getByRole("tab", { name: /NetBird/ })).toBeVisible();
		await expect(page.getByRole("tab", { name: /Cloudflare/ })).toBeVisible();

		await page.getByRole("tab", { name: /NetBird/ }).click();
		await expect(page.getByText("https://100.80.0.10:8443", { exact: true })).toBeVisible();
		await page.getByRole("tab", { name: /Cloudflare/ }).click();
		await expect(page.getByRole("link", { name: "https://antre.example.com" }).last()).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("auth step renders actionable controls when shown", async ({ page }) => {
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const authHeading = page.getByRole("heading", { name: "Secure your instance", exact: true });
		const isAuthStepVisible = await authHeading.isVisible().catch(() => false);

		if (!isAuthStepVisible) {
			// When auth is not needed, the wizard may show identity, OpenClaw import, or LLM step
			const anyStepHeading = page.getByRole("heading", {
				name: /^(Add LLMs|Add providers|Set up your identity|Import from OpenClaw|Import your data)$/,
			});
			await expect(anyStepHeading).toBeVisible();
			return;
		}

		const passkeyCard = page.getByRole("radio", { name: /^Passkey/ });
		const passwordCard = page.getByRole("radio", { name: /^Password/ });
		await expect(passkeyCard).toBeVisible();
		await expect(passwordCard).toBeVisible();

		await passwordCard.click();
		const passwordInput = page.getByLabel(/^Password(?: \*)?$/);
		const confirmPasswordInput = page.getByLabel("Confirm password", { exact: true });
		await expect(passwordInput).toHaveAttribute("type", "password");
		await expect(passwordInput).toHaveAttribute("autocomplete", "new-password");
		await expect(confirmPasswordInput).toHaveAttribute("type", "password");
		await expect(confirmPasswordInput).toHaveAttribute("autocomplete", "new-password");
		await expect(page.getByRole("button", { name: /Set password|Skip/i }).first()).toBeVisible();
	});

	test("identity step has name input", async ({ page }) => {
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const identityHeading = page.getByRole("heading", { name: "Set up your identity", exact: true });
		const identityStep = await moveToIdentityStep(page);

		if (identityStep.blockedByAuth) {
			const authHeading = page.getByRole("heading", {
				name: "Secure your instance",
				exact: true,
			});
			await expect(authHeading).toBeVisible();
			await expect(page.getByRole("radio", { name: /^Passkey/ })).toBeVisible();
			await expect(page.getByRole("radio", { name: /^Password/ })).toBeVisible();
			await expect(page.getByText("Setup code", { exact: true })).toBeVisible();
			return;
		}

		if (!identityStep.reached) {
			const currentHeading = onboardingCard(page).getByRole("heading", { level: 2 }).first();
			await expect(currentHeading).toBeVisible();
			const headingText = (await currentHeading.textContent())?.trim() || "";
			expect(["Add LLMs", "Voice (optional)", "Remote access", "Connect a channel"]).toContain(headingText);
			const canSkip = await clickFirstVisibleButton(page, { name: /skip/i });
			const canContinue = await clickFirstVisibleButton(page, { name: /continue/i });
			expect(canSkip || canContinue).toBeTruthy();
			return;
		}

		await expect(identityHeading).toBeVisible();
		await expect(page.getByPlaceholder("e.g. Alice")).toBeVisible();
		await expect(page.getByPlaceholder("e.g. Rex")).toBeVisible();
		await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
	});

	test("summary shows installed ACP agents", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockOnboardingExternalAgents(page, [
			{ kind: "codex", name: "Codex", installed: true, isAcp: false, version: null },
			{ kind: "acp-copilot", name: "ACP: Copilot", installed: true, isAcp: true, version: null },
			{ kind: "acp-gemini", name: "ACP: Gemini", installed: false, isAcp: true, version: null },
		]);

		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");
		await waitForOnboardingWsOpen(page);
		expect(await moveToSummaryStep(page)).toBeTruthy();

		const acpRow = onboardingCard(page)
			.getByRole("listitem")
			.filter({ has: page.getByText("ACP agents", { exact: true }) });
		await expect(acpRow).toBeVisible();
		await expect(acpRow.getByText("ACP: Copilot", { exact: true })).toBeVisible();
		await expect(acpRow.getByText("ACP: Gemini", { exact: true })).toHaveCount(0);
		await expect(acpRow.getByText("Codex", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("LLM step shows the providers however late the connection", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => {
			window.__antreTestRpcTimeoutMs = 800;
		});
		await page.routeWebSocket("**/ws/chat", async (socket) => {
			await new Promise((resolve) => setTimeout(resolve, 4_000));
			socket.connectToServer();
		});
		await page.goto("/onboarding");
		expect(await moveToLlmStep(page)).toBeTruthy();
		await waitForOnboardingWsOpen(page);
		await expect(page.getByText("OpenAI", { exact: true }).first()).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("LLM step says why it has no provider", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "providers.available": { __error: "The provider list is locked" } });
		await page.goto("/onboarding");
		expect(await moveToLlmStep(page)).toBeTruthy();
		await expect(page.getByRole("alert")).toContainText("The request was invalid.");
		await expect(page.getByRole("button", { name: "Skip for now", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("voice step waits for a connection that was lost", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// Answered here at once: the delay below would otherwise also measure how busy the machine is.
		await mockRpcs(page, { "voice.providers.all": { stt: [], tts: [] } });
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");
		await waitForOnboardingWsOpen(page);
		expect(await moveToLlmStep(page)).toBeTruthy();
		expect(await page.evaluate(() => window.__ANTRE__?.voice_enabled)).toBe(true);

		await page.evaluate(() => {
			// The next connection is tried after a second.
			window.__antreTestRpcTimeoutMs = 600;
			window.__antre_state.ws.close();
		});
		await page.getByRole("button", { name: "Skip for now", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Voice (optional)", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("LLM step shows detected ACP agents before provider choices", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockOnboardingExternalAgents(page, [
			{ kind: "acp-copilot", name: "ACP: Copilot", installed: true, isAcp: true, version: null },
			{ kind: "acp-gemini", name: "ACP: Gemini", installed: false, isAcp: true, version: null },
			{ kind: "codex", name: "Codex", installed: true, isAcp: false, version: null },
		]);

		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");
		await waitForOnboardingWsOpen(page);
		expect(await moveToLlmStep(page)).toBeTruthy();

		const acpPanel = page.getByTestId("detected-acp-agents");
		await expect(acpPanel).toBeVisible();
		await expect(acpPanel.getByText("ACP: Copilot", { exact: true })).toBeVisible();
		await expect(acpPanel.getByText("ACP: Gemini", { exact: true })).toHaveCount(0);
		await expect(acpPanel.getByText("Codex", { exact: true })).toHaveCount(0);
		await expect(acpPanel.getByText(/you can skip LLM setup/)).toBeVisible();
		await expect(page.getByRole("button", { name: "Skip for now", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("mobile onboarding layout avoids horizontal overflow", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		await expect(onboardingCard(page)).toBeVisible();
		await expect.poll(() => horizontalOverflowPx(page), { timeout: 10_000 }).toBeLessThan(2);
		for (const fontSize of await onboardingInputFontSizesPx(page)) expect(fontSize).toBeGreaterThanOrEqual(16);

		const authHeading = page.getByRole("heading", { name: "Secure your instance", exact: true });
		if (await authHeading.isVisible().catch(() => false)) {
			const skipBtn = page.getByRole("button", { name: "Skip for now", exact: true });
			if (await skipBtn.isVisible().catch(() => false)) {
				await skipBtn.click();
			}
		}

		const identityHeading = page.getByRole("heading", { name: "Set up your identity", exact: true });
		if (await identityHeading.isVisible().catch(() => false)) {
			await expect(page.getByPlaceholder("e.g. Alice")).toBeVisible();
			await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
		}

		await expect.poll(() => horizontalOverflowPx(page), { timeout: 10_000 }).toBeLessThan(2);
		for (const fontSize of await onboardingInputFontSizesPx(page)) expect(fontSize).toBeGreaterThanOrEqual(16);

		// The step with the most fields.
		expect(await moveToChannelStep(page)).toBeTruthy();
		await page.getByRole("button", { name: "Matrix", exact: true }).click();
		await expect(page.getByLabel("Homeserver URL", { exact: true })).toBeVisible();
		await expect.poll(() => horizontalOverflowPx(page), { timeout: 10_000 }).toBeLessThan(2);
		const fontSizes = await onboardingInputFontSizesPx(page);
		expect(fontSizes.length).toBeGreaterThan(5);
		for (const fontSize of fontSizes) expect(fontSize).toBeGreaterThanOrEqual(16);
		expect(pageErrors).toEqual([]);
	});

	test("page has no JS errors through wizard", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		await expect(onboardingCard(page)).toBeVisible();
		await expect(page.getByText("Loading…")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("telegram bot fields disable credential autofill", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const reachedLlm = await moveToLlmStep(page);
		expect(reachedLlm).toBeTruthy();
		await expect(page.getByRole("heading", { name: LLM_STEP_HEADING })).toBeVisible();
		await page.getByRole("button", { name: "Skip for now", exact: true }).click();

		const channelHeading = page.getByRole("heading", { name: "Connect a channel", exact: true });
		for (let i = 0; i < 6; i++) {
			if (await channelHeading.isVisible().catch(() => false)) {
				break;
			}
			// Each step may have "Continue", "Skip for now", or both. Try either.
			const nextBtn = page.getByRole("button", { name: /^(Continue|Skip for now)$/ }).first();
			await expect(nextBtn).toBeVisible({ timeout: 5_000 });
			await nextBtn.click();
			await page.waitForTimeout(300);
		}

		await expect(channelHeading).toBeVisible();

		let telegramUserInput = page.locator('input[name="telegram_bot_username"]');
		if (!(await isVisible(telegramUserInput))) {
			const telegramSelectBtn = page.getByRole("button", { name: "Telegram", exact: true });
			if (await isVisible(telegramSelectBtn)) {
				await telegramSelectBtn.click();
			}
		}

		telegramUserInput = page.locator('input[name="telegram_bot_username"]');
		if (!(await isVisible(telegramUserInput))) {
			test.skip(true, "Telegram onboarding option is not available in this run");
			return;
		}

		await expect(telegramUserInput).toHaveAttribute("autocomplete", "off");
		await expect(telegramUserInput).toHaveAttribute("name", "telegram_bot_username");
		const tokenInput = page.locator('input[name="telegram_bot_token"]');
		await expect(tokenInput).toHaveAttribute("type", "password");
		await expect(tokenInput).toHaveAttribute("autocomplete", "new-password");
		await expect(tokenInput).toHaveAttribute("name", "telegram_bot_token");
		expect(pageErrors).toEqual([]);
	});

	test("slack native streaming selection persists through onboarding", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		expect(await moveToChannelStep(page)).toBeTruthy();
		await page.getByRole("button", { name: "Slack", exact: true }).click();

		await page.evaluate(async () => {
			const onboardingScript = document.querySelector('script[type="module"][src*="js/onboarding-app.js"]');
			if (!onboardingScript) throw new Error("onboarding-app.js script not found");
			const appUrl = new URL(onboardingScript.src, window.location.origin).href;
			const marker = "js/onboarding-app.js";
			const prefix = appUrl.slice(0, appUrl.indexOf(marker));
			const state = await import(`${prefix}js/state.js`);
			const wsOpen = typeof WebSocket === "undefined" ? 1 : WebSocket.OPEN;
			window.__onboardingSlackAddRequest = null;
			state.setConnected(true);
			state.setWs({
				readyState: wsOpen,
				send(raw) {
					const req = JSON.parse(raw || "{}");
					const resolver = state.pending[req.id];
					if (!resolver) return;
					if (req.method === "channels.add") window.__onboardingSlackAddRequest = req.params || null;
					resolver({ ok: true, payload: {} });
					delete state.pending[req.id];
				},
			});
		});

		await page.locator('input[name="slack_account_id"]').fill("onboarding-slack");
		await page.locator('input[name="slack_bot_token"]').fill("xoxb-test");
		await page.locator('input[name="slack_app_token"]').fill("xapp-test");
		await page.getByText("Advanced config JSON", { exact: true }).click();
		await page
			.locator('textarea[name="channel_advanced_config"]')
			.fill('{"stream_mode":"native","thread_replies":false,"rich_blocks":true}');
		await page.getByRole("button", { name: "Connect Slack", exact: true }).click();

		await expect
			.poll(() => page.evaluate(() => window.__onboardingSlackAddRequest))
			.toMatchObject({
				account_id: "onboarding-slack",
				config: { stream_mode: "native", thread_replies: true, rich_blocks: false },
			});
		expect(pageErrors).toEqual([]);
	});

	test("whatsapp pairing renders SVG QR from channel event", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, { "channels.add": {}, "channels.status": { channels: [] } });
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const reachedChannel = await moveToChannelStep(page);
		if (!reachedChannel) {
			test.skip(true, "could not reach channel step in this onboarding flow");
			return;
		}

		const channelHeading = page.getByRole("heading", { name: "Connect a channel", exact: true });
		await expect(channelHeading).toBeVisible();

		const whatsappSelectBtn = page.getByRole("button", { name: "WhatsApp", exact: true });
		if (await isVisible(whatsappSelectBtn)) {
			await whatsappSelectBtn.click();
		}

		const accountId = "e2e-whatsapp";
		await page.getByLabel("Account ID (optional)", { exact: true }).fill(accountId);
		await page.getByRole("button", { name: "Start pairing", exact: true }).click();
		await expect(page.getByText("Waiting for QR code…", { exact: true })).toBeVisible();

		rpc.emit("channel", {
			kind: "pairing_qr_code",
			channel_type: "whatsapp",
			account_id: accountId,
			qr_data: "2@mock_payload",
			qr_svg:
				"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 21 21'><rect width='21' height='21' fill='#fff'/><rect x='2' y='2' width='5' height='5' fill='#000'/></svg>",
		});

		const qrImage = page.getByRole("img", { name: "WhatsApp pairing QR code", exact: true });
		await expect(qrImage).toBeVisible();
		await expect.poll(() => qrImage.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
		await expect(page.getByText("2@mock_payload")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("whatsapp pairing falls back to polling channels.status for QR", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const reachedChannel = await moveToChannelStep(page);
		if (!reachedChannel) {
			test.skip(true, "could not reach channel step in this onboarding flow");
			return;
		}

		const whatsappSelectBtn = page.getByRole("button", { name: "WhatsApp", exact: true });
		if (await isVisible(whatsappSelectBtn)) {
			await whatsappSelectBtn.click();
		}

		const accountInput = page.getByLabel("Account ID (optional)", { exact: true });
		await expect(accountInput).toBeVisible();

		const accountId = "e2e-wa-poll";

		// Mock WebSocket: channels.add succeeds, channels.status returns QR data
		// (simulating the polling fallback path — no channel event is emitted).
		await page.evaluate(
			async ({ accountIdArg }) => {
				const onboardingScript = document.querySelector('script[type="module"][src*="js/onboarding-app.js"]');
				if (!onboardingScript) throw new Error("onboarding-app.js script not found");
				const appUrl = new URL(onboardingScript.src, window.location.origin).href;
				const marker = "js/onboarding-app.js";
				const prefix = appUrl.slice(0, appUrl.indexOf(marker));
				const state = await import(`${prefix}js/state.js`);
				const wsOpen = typeof WebSocket === "undefined" ? 1 : WebSocket.OPEN;
				state.setConnected(true);
				state.setWs({
					readyState: wsOpen,
					send(raw) {
						const req = JSON.parse(raw || "{}");
						const resolver = state.pending[req.id];
						if (!resolver) return;
						if (req.method === "channels.add") {
							resolver({ ok: true, payload: {} });
						} else if (req.method === "channels.status") {
							// Return QR data in the extra field, simulating the polling path.
							resolver({
								ok: true,
								payload: {
									channels: [
										{
											type: "whatsapp",
											account_id: accountIdArg,
											status: "disconnected",
											extra: { qr_data: "2@polled_qr_payload" },
										},
									],
								},
							});
						} else {
							resolver({ ok: false, error: { message: `unexpected rpc: ${req.method}` } });
						}
						delete state.pending[req.id];
					},
				});
			},
			{ accountIdArg: accountId },
		);

		await accountInput.fill(accountId);
		await page.getByRole("button", { name: "Start pairing", exact: true }).click();

		// The polling fallback runs every 2s. Wait for QR data to appear.
		// It should render as raw text since no SVG was provided via polling.
		const qrFallback = page.getByText("2@polled_qr_payload");
		await expect(qrFallback).toBeVisible({ timeout: 10_000 });
		expect(pageErrors).toEqual([]);
	});

	test("whatsapp pairing with default account ID polls and renders SVG QR", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		// Navigate to "Connect a channel" by repeatedly clicking Skip/Continue.
		const channelHeading = page.getByRole("heading", { name: "Connect a channel", exact: true });
		await expect
			.poll(
				async () => {
					if (await isVisible(channelHeading)) return true;
					// Skip or advance whatever step is on screen.
					// All skip buttons say "Skip for now" (via i18n).
					const skipBtn = page.getByRole("button", { name: "Skip for now", exact: true }).first();
					const continueBtn = page.getByRole("button", { name: "Continue", exact: true }).first();
					const userNameInput = page.getByPlaceholder("e.g. Alice");
					if (await isVisible(userNameInput)) {
						await userNameInput.fill("E2E User");
						const agentNameInput = page.getByPlaceholder("e.g. Rex");
						if (await isVisible(agentNameInput)) await agentNameInput.fill("E2E Bot");
						if (await isVisible(continueBtn)) await continueBtn.click();
					} else if (await isVisible(skipBtn)) {
						await skipBtn.click();
					} else if (await isVisible(continueBtn)) {
						await continueBtn.click();
					}
					return false;
				},
				{ timeout: 60_000, intervals: [1000] },
			)
			.toBeTruthy();
		if (!(await isVisible(channelHeading))) {
			test.skip(true, "could not reach channel step in this onboarding flow");
			return;
		}

		// Select WhatsApp from channel type grid (may be auto-selected if only one offered)
		const whatsappSelectBtn = page.getByRole("button", { name: "WhatsApp", exact: true });
		if (await isVisible(whatsappSelectBtn)) {
			await whatsappSelectBtn.click();
		}

		// The WhatsApp form uses placeholder "main" for the Account ID field.
		const accountInput = page.getByPlaceholder("main");
		await expect(accountInput).toBeVisible({ timeout: 5_000 });

		// Leave account ID empty — the form defaults to "main".
		// The bug was that the polling useEffect used accountId.trim() (empty)
		// instead of accountId.trim() || "main", so channel matching failed.
		const svg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/></svg>';

		await page.evaluate(
			async ({ svgArg }) => {
				const onboardingScript = document.querySelector('script[type="module"][src*="js/onboarding-app.js"]');
				if (!onboardingScript) throw new Error("onboarding-app.js script not found");
				const appUrl = new URL(onboardingScript.src, window.location.origin).href;
				const marker = "js/onboarding-app.js";
				const prefix = appUrl.slice(0, appUrl.indexOf(marker));
				const state = await import(`${prefix}js/state.js`);
				const wsOpen = typeof WebSocket === "undefined" ? 1 : WebSocket.OPEN;
				state.setConnected(true);
				state.setWs({
					readyState: wsOpen,
					send(raw) {
						const req = JSON.parse(raw || "{}");
						const resolver = state.pending[req.id];
						if (!resolver) return;
						if (req.method === "channels.add") {
							resolver({ ok: true, payload: {} });
						} else if (req.method === "channels.status") {
							// Return QR SVG with account_id "main" — the default
							resolver({
								ok: true,
								payload: {
									channels: [
										{
											type: "whatsapp",
											account_id: "main",
											status: "disconnected",
											extra: { qr_data: "2@default_poll", qr_svg: svgArg },
										},
									],
								},
							});
						} else {
							resolver({ ok: false, error: { message: `unexpected rpc: ${req.method}` } });
						}
						delete state.pending[req.id];
					},
				});
			},
			{ svgArg: svg },
		);

		// Do NOT fill the account input — leave it empty to test the || "main" fallback.
		await page.getByRole("button", { name: "Start pairing", exact: true }).click();

		// The QR SVG should render as an <img> via the blob URL path.
		const qrImage = page.locator('img[alt="WhatsApp pairing QR code"]');
		await expect(qrImage).toBeVisible({ timeout: 10_000 });
		expect(pageErrors).toEqual([]);
	});

	test("the channel selector draws the logo of each channel, two on a line", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// Every channel, when the server offers some only.
		await page.addInitScript(() => {
			let gon;
			Object.defineProperty(window, "__ANTRE__", {
				get: () => gon,
				set: (value) => {
					gon = {
						...value,
						channels_offered: ["telegram", "whatsapp", "msteams", "discord", "slack", "matrix", "nostr", "signal"],
					};
				},
			});
		});
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");
		expect(await moveToChannelStep(page)).toBe(true);

		const choices = page.getByTestId("channel-type-selector").getByRole("button");
		await expect(choices).toHaveText([
			"Telegram",
			"WhatsApp",
			"Microsoft Teams",
			"Discord",
			"Slack",
			"Matrix",
			"Nostr",
			"Signal",
		]);
		const masks = await choices.evaluateAll((buttons) =>
			buttons.map((button) => {
				const logo = button.querySelector("[aria-hidden='true']");
				const style = window.getComputedStyle(logo);
				return { image: style.maskImage || style.webkitMaskImage, width: logo.getBoundingClientRect().width };
			}),
		);
		for (const mask of masks) {
			expect(mask.image).toContain("url(");
			expect(mask.width).toBeGreaterThan(16);
		}
		expect(new Set(masks.map((mask) => mask.image)).size).toBe(8);
		const tops = await choices.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
		expect(tops[0]).toBe(tops[1]);
		expect(tops[2]).toBeGreaterThan(tops[1]);
		expect(pageErrors).toEqual([]);
	});

	test("a repository that cannot be installed is said in a toast, and stays in its field", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "skills.install": { __error: "This repository does not exist" } });
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");
		expect(await moveToLlmStep(page)).toBeTruthy();
		const skillsHeading = page.getByRole("heading", { name: "Bundled skills", exact: true });
		await expect
			.poll(
				async () => {
					if (await isVisible(skillsHeading)) return true;
					await advanceVisibleOnboardingStep(page);
					return false;
				},
				{ timeout: 30_000 },
			)
			.toBe(true);

		await page.getByRole("tab", { name: "Repositories", exact: true }).click();
		await page.getByLabel("Skill repository", { exact: true }).fill("nobody/nothing");
		await page.getByRole("button", { name: "Install", exact: true }).first().click();
		await expect(page.getByTestId("toast")).toContainText(/^Failed: /);
		await expect(page.getByLabel("Skill repository", { exact: true })).toHaveValue("nobody/nothing");
		expect(pageErrors).toEqual([]);
	});

	test("the Teams endpoint is copied, and its button says so", async ({ page, context }) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");
		expect(await moveToChannelStep(page)).toBe(true);

		await page.getByRole("button", { name: "Microsoft Teams", exact: true }).click();
		await page.getByLabel("App ID (Bot ID from Azure)", { exact: true }).fill("app-1");
		await page.getByRole("button", { name: "Generate endpoint", exact: true }).click();
		const endpoint = page.getByRole("textbox", { name: "Messaging endpoint", exact: true });
		await expect(endpoint).toHaveValue(/\/api\/channels\/msteams\/app-1\/webhook\?secret=/);
		await page.getByRole("button", { name: "Copy Messaging endpoint", exact: true }).click();
		await expect(page.getByRole("button", { name: "Copied!", exact: true })).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await endpoint.inputValue());
		expect(pageErrors).toEqual([]);
	});

	test("matrix onboarding exposes advanced config patch and storage note", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		const reachedChannel = await moveToChannelStep(page);
		if (!reachedChannel) {
			test.skip(true, "could not reach channel step in this onboarding flow");
			return;
		}

		const storage = page.getByText(/stored in Antre's internal database \(.+antre\.db\)/);
		await expect(storage).toBeHidden();
		await page.getByText("Where channels are stored", { exact: true }).click();
		await expect(storage).toBeVisible();

		const matrixSelectBtn = page.getByRole("button", { name: "Matrix", exact: true });
		if (await isVisible(matrixSelectBtn)) {
			await matrixSelectBtn.click();
		}

		const homeserverInput = page.locator('input[name="matrix_homeserver"]');
		if (!(await isVisible(homeserverInput))) {
			test.skip(true, "Matrix onboarding option is not available in this run");
			return;
		}
		await expect(page.getByText("Encrypted chats need OIDC or a password", { exact: true })).toBeVisible();
		await page.getByText("Why, and how to verify the device", { exact: true }).click();
		await expect(
			page.getByText("Encrypted Matrix chats require OIDC or Password auth.", { exact: false }),
		).toBeVisible();
		await expect(
			page.getByText("Password is the default because it supports encrypted Matrix chats", { exact: false }),
		).toBeVisible();
		await expect(
			page.getByText("Use OIDC (recommended) or Password so Antre creates and persists its own Matrix device keys", {
				exact: false,
			}),
		).toBeVisible();
		await expect(
			page.getByText("reuses an existing Matrix session without that device's private encryption keys", {
				exact: false,
			}),
		).toBeVisible();
		await expect(page.getByText("verify yes", { exact: false })).toBeVisible();

		await page.evaluate(async () => {
			const onboardingScript = document.querySelector('script[type="module"][src*="js/onboarding-app.js"]');
			if (!onboardingScript) throw new Error("onboarding-app.js script not found");
			const appUrl = new URL(onboardingScript.src, window.location.origin).href;
			const marker = "js/onboarding-app.js";
			const markerIdx = appUrl.indexOf(marker);
			if (markerIdx < 0) throw new Error("onboarding-app.js marker not found in script URL");
			const prefix = appUrl.slice(0, markerIdx);
			const state = await import(`${prefix}js/state.js`);
			const wsOpen = typeof WebSocket === "undefined" ? 1 : WebSocket.OPEN;
			window.__matrixOnboardingAddRequest = null;
			state.setConnected(true);
			state.setWs({
				readyState: wsOpen,
				send(raw) {
					const req = JSON.parse(raw || "{}");
					const resolver = state.pending[req.id];
					if (!resolver) return;
					if (req.method === "channels.add") {
						window.__matrixOnboardingAddRequest = req.params || null;
						resolver({ ok: true, payload: {} });
					} else if (req.method === "channels.status") {
						resolver({ ok: true, payload: { channels: [] } });
					} else {
						resolver({ ok: false, error: { message: `unexpected rpc in onboarding matrix test: ${req.method}` } });
					}
					delete state.pending[req.id];
				},
			});
		});

		const authSelect = page.getByLabel("Authentication", { exact: true });
		await expect(authSelect).toHaveValue("password");
		await homeserverInput.fill("https://matrix.example.com");
		await expect(page.getByLabel("Let Antre own this Matrix account", { exact: true })).toBeChecked();
		await authSelect.selectOption("access_token");
		await page.locator('input[name="matrix_credential"]').fill("syt_test_token");
		await page.getByText("Advanced config JSON", { exact: true }).click();
		await page
			.locator('textarea[name="channel_advanced_config"]')
			.fill('{"reply_to_message":true,"stream_mode":"off"}');
		await page.getByRole("button", { name: "Connect Matrix", exact: true }).click();

		await expect.poll(() => page.evaluate(() => window.__matrixOnboardingAddRequest)).not.toBeNull();

		const sentRequest = await page.evaluate(() => window.__matrixOnboardingAddRequest);
		expect(sentRequest.account_id).toMatch(/^matrix-example-com-[a-z0-9]{6}$/);
		expect(sentRequest.config).toMatchObject({
			homeserver: "https://matrix.example.com",
			access_token: "syt_test_token",
			ownership_mode: "user_managed",
			otp_self_approval: true,
			otp_cooldown_secs: 300,
			reply_to_message: true,
			stream_mode: "off",
		});
		expect(pageErrors).toEqual([]);
	});

	test("llm provider api key form includes key source hint", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toMatch(/^\/(?:onboarding|chats\/.+)$/);

		const pathname = new URL(page.url()).pathname;
		if (/^\/chats\//.test(pathname)) {
			expect(pageErrors).toEqual([]);
			return;
		}

		const reachedLlm = await moveToLlmStep(page);
		expect(reachedLlm).toBeTruthy();

		const llmHeading = page.getByRole("heading", { name: LLM_STEP_HEADING });
		await expect(llmHeading).toBeVisible();

		// Providers with key-source help links. The test picks the first one
		// that shows a "Configure" button (i.e. is not already configured from
		// environment variables). A broad list avoids flakes when the user has
		// several providers pre-configured locally.
		const candidates = [
			{ providerName: "OpenAI", linkName: "OpenAI Platform" },
			{ providerName: "Kimi Code", linkName: "Kimi Code Console" },
			{ providerName: "Anthropic", linkName: "Anthropic Console" },
			{ providerName: "DeepSeek", linkName: "DeepSeek Platform" },
			{ providerName: "Groq", linkName: "Groq Console" },
			{ providerName: "Mistral", linkName: "Mistral Console" },
			{ providerName: "Google Gemini", linkName: "Google AI Studio" },
			{ providerName: "xAI (Grok)", linkName: "xAI Console" },
			{ providerName: "Cerebras", linkName: "Cerebras Cloud" },
			{ providerName: "Venice", linkName: "Venice Settings" },
			{ providerName: "NEAR AI Cloud", linkName: "NEAR AI Cloud" },
			{ providerName: "OpenRouter", linkName: "OpenRouter Settings" },
			{ providerName: "Moonshot", linkName: "Moonshot Platform" },
			{ providerName: "MiniMax", linkName: "MiniMax Platform" },
		];
		let matched = false;
		for (const candidate of candidates) {
			const row = providerRow(page, candidate.providerName);
			if ((await row.count()) === 0) continue;

			const configureBtn = row.getByRole("button", { name: "Configure", exact: true }).first();
			if (await configureBtn.isVisible().catch(() => false)) {
				await configureBtn.click();
				await expect(page.getByRole("link", { name: candidate.linkName })).toBeVisible();
				matched = true;
				break;
			}
		}

		// If every candidate is already configured from env, skip gracefully.
		if (!matched) {
			test.skip(true, "all API-key providers are pre-configured; cannot test key source hint");
			return;
		}
		expect(pageErrors).toEqual([]);
	});

	test("moonshot configuration surfaces Kimi K3 in model selection", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/auth/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ authenticated: true, setup_required: false, localhost_only: true }),
			});
		});

		await page.addInitScript(() => {
			const rpcPayloads = {
				connect: { type: "hello-ok" },
				"providers.available": [
					{
						name: "moonshot",
						displayName: "Moonshot",
						authType: "api-key",
						configured: false,
						defaultBaseUrl: "https://api.moonshot.ai/v1",
						baseUrl: "https://api.moonshot.ai/v1",
						requiresModel: false,
					},
				],
				"providers.validate_key": {
					valid: true,
					models: [
						{ id: "kimi-k3", displayName: "Kimi K3", provider: "moonshot", supportsTools: true },
						{
							id: "kimi-k2.7-code-highspeed",
							displayName: "Kimi K2.7 Code Highspeed",
							provider: "moonshot",
							supportsTools: true,
						},
					],
				},
				"models.test": { ok: true },
			};

			class FakeWebSocket {
				static CONNECTING = 0;
				static OPEN = 1;
				static CLOSING = 2;
				static CLOSED = 3;

				readyState = FakeWebSocket.CONNECTING;
				onopen = null;
				onmessage = null;
				onclose = null;

				constructor() {
					queueMicrotask(() => {
						this.readyState = FakeWebSocket.OPEN;
						this.onopen?.({});
					});
				}

				send(raw) {
					const request = JSON.parse(raw || "{}");
					const payload = rpcPayloads[request.method] || {};
					const response = { type: "res", id: request.id, ok: true, payload };
					queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(response) }));
				}

				close() {
					this.readyState = FakeWebSocket.CLOSED;
					this.onclose?.({});
				}
			}

			window.WebSocket = FakeWebSocket;
		});

		await page.goto("/onboarding");
		await moveToLlmStep(page);
		await page.getByRole("button", { name: /All providers/ }).click();

		const moonshotRow = providerRow(page, "Moonshot");
		await moonshotRow.getByRole("button", { name: "Configure", exact: true }).click();
		await moonshotRow.getByLabel("API key", { exact: true }).fill("sk-test-moonshot");
		await moonshotRow.getByRole("button", { name: "Save", exact: true }).click();

		await expect(moonshotRow.getByText("Select preferred models", { exact: true })).toBeVisible();
		await expect(moonshotRow.getByText("Kimi K3", { exact: true })).toBeVisible();
		await expect(moonshotRow.getByText("kimi-k3", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("configured non-default LLM providers appear in recommended onboarding list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await page.route("**/api/auth/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ authenticated: true, setup_required: false, localhost_only: true }),
			});
		});

		await page.addInitScript(() => {
			class FakeWebSocket {
				static CONNECTING = 0;
				static OPEN = 1;
				static CLOSING = 2;
				static CLOSED = 3;

				readyState = FakeWebSocket.CONNECTING;
				onopen = null;
				onmessage = null;
				onclose = null;

				constructor() {
					queueMicrotask(() => {
						this.readyState = FakeWebSocket.OPEN;
						this.onopen?.({});
					});
				}

				send(raw) {
					const request = JSON.parse(raw || "{}");
					let payload = {};
					if (request.method === "connect") {
						payload = { type: "hello-ok" };
					} else if (request.method === "providers.available") {
						payload = [
							{ name: "openai", displayName: "OpenAI", authType: "api-key", configured: false },
							{ name: "perplexity", displayName: "Perplexity", authType: "api-key", configured: true },
							{ name: "together", displayName: "Together AI", authType: "api-key", configured: false },
						];
					}
					const response = { type: "res", id: request.id, ok: true, payload };
					queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(response) }));
				}

				close() {
					this.readyState = FakeWebSocket.CLOSED;
					this.onclose?.({});
				}
			}

			window.WebSocket = FakeWebSocket;
		});

		await page.goto("/onboarding");
		await moveToLlmStep(page);

		const recommendedList = page.getByRole("list", { name: "Recommended", exact: true });
		await expect(recommendedList.getByText("Perplexity", { exact: true })).toBeVisible();
		await expect(recommendedList.getByText("Together AI", { exact: true })).toHaveCount(0);
		await expect(page.getByRole("button", { name: /All providers \(1 more\)/ })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("a voice provider without a key says so in a coloured badge", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const provider = { id: "whisper", name: "OpenAI Whisper", type: "stt", category: "cloud", enabled: false };
		await mockRpcs(page, { "voice.providers.all": { stt: [{ ...provider, available: false }], tts: [] } });
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		expect(await moveToVoiceStep(page)).toBe(true);
		const badge = providerRow(page, "OpenAI Whisper").getByText("Key needed", { exact: true }).locator("..");
		await expect(badge).toBeVisible();
		const style = await badge.evaluate((node) => {
			const { backgroundColor, borderTopLeftRadius } = window.getComputedStyle(node);
			return { background: backgroundColor, radius: Number.parseFloat(borderTopLeftRadius) };
		});
		expect(style.background).not.toBe("rgba(0, 0, 0, 0)");
		expect(style.radius).toBeGreaterThan(0);
		expect(pageErrors).toEqual([]);
	});

	test("voice onboarding saves whisper base URL without requiring an API key", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");

		await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toMatch(/^\/(?:onboarding|chats\/.+)$/);
		if (/^\/chats\//.test(new URL(page.url()).pathname)) {
			expect(pageErrors).toEqual([]);
			return;
		}

		const reachedVoice = await moveToVoiceStep(page);
		if (!reachedVoice) {
			test.skip(true, "voice step not reachable in this onboarding run");
			return;
		}

		const whisperRow = providerRow(page, "OpenAI Whisper");
		if (!(await isVisible(whisperRow))) {
			test.skip(true, "OpenAI Whisper row not available in this onboarding run");
			return;
		}

		await page.evaluate(async () => {
			const onboardingScript = document.querySelector('script[type="module"][src*="js/onboarding-app.js"]');
			if (!onboardingScript) throw new Error("onboarding-app.js script not found");
			const appUrl = new URL(onboardingScript.src, window.location.origin).href;
			const marker = "js/onboarding-app.js";
			const markerIdx = appUrl.indexOf(marker);
			if (markerIdx < 0) throw new Error("onboarding-app.js marker not found in script URL");
			const prefix = appUrl.slice(0, markerIdx);
			const state = await import(`${prefix}js/state.js`);
			const wsOpen = typeof WebSocket === "undefined" ? 1 : WebSocket.OPEN;
			window.__voiceOnboardingSaveSettingsRequest = null;
			state.setConnected(true);
			state.setWs({
				readyState: wsOpen,
				send(raw) {
					const req = JSON.parse(raw || "{}");
					const resolver = state.pending[req.id];
					if (!resolver) return;
					if (req.method === "voice.config.save_settings") {
						window.__voiceOnboardingSaveSettingsRequest = req.params || null;
						resolver({ ok: true, payload: { ok: true } });
					} else if (req.method === "voice.provider.toggle") {
						resolver({ ok: true, payload: { ok: true } });
					} else if (req.method === "voice.providers.all") {
						resolver({
							ok: true,
							payload: {
								stt: [
									{
										id: "whisper",
										name: "OpenAI Whisper",
										type: "stt",
										category: "cloud",
										available: true,
										enabled: true,
										keySource: "config",
										settings: { baseUrl: "http://127.0.0.1:8001/v1" },
										capabilities: { baseUrl: true },
									},
								],
								tts: [],
							},
						});
					} else {
						resolver({
							ok: false,
							error: { message: `unexpected rpc in onboarding voice test: ${req.method}` },
						});
					}
					delete state.pending[req.id];
				},
			});
		});

		await whisperRow.getByRole("button", { name: "Configure", exact: true }).click();
		await whisperRow.locator('input[data-field="baseUrl"]').fill("http://127.0.0.1:8001/v1");
		await whisperRow.getByRole("button", { name: "Save", exact: true }).click();

		await expect.poll(() => page.evaluate(() => window.__voiceOnboardingSaveSettingsRequest)).not.toBeNull();

		const sentRequest = await page.evaluate(() => window.__voiceOnboardingSaveSettingsRequest);
		expect(sentRequest).toMatchObject({
			provider: "whisper",
			baseUrl: "http://127.0.0.1:8001/v1",
		});
		expect(pageErrors).toEqual([]);
	});

	test("a step opens at its title, which takes the focus", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 600 });
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");
		expect(await moveToLlmStep(page)).toBeTruthy();

		const llmTitle = page.getByRole("heading", { name: LLM_STEP_HEADING });
		const skip = page.getByRole("button", { name: "Skip for now", exact: true });
		await skip.scrollIntoViewIfNeeded();
		await expect(llmTitle).not.toBeInViewport();
		await skip.click();
		await expect(llmTitle).toHaveCount(0);
		const title = onboardingCard(page).getByRole("heading", { level: 2 });
		await expect(title).toBeInViewport();
		await expect(title).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("the wizard says in French that the server does not answer, and tries again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		let answers = false;
		await page.route("**/api/auth/status", (route) =>
			answers ? route.continue() : route.fulfill({ status: 500, body: "broken" }),
		);
		await page.goto("/onboarding");
		await expect(page.getByRole("alert")).toContainText("Antre ne répond pas");
		answers = true;
		await page.getByRole("button", { name: "Réessayer", exact: true }).click();
		await expect(onboardingCard(page).getByRole("heading", { level: 2 })).toBeVisible();
		await expect(page.getByRole("alert")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("on the machine itself, the security step is skipped by its own button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/auth/status", (route) =>
			route.fulfill({ json: { authenticated: false, setup_required: true, localhost_only: true } }),
		);
		const setups = [];
		await page.route("**/api/auth/setup", (route) => {
			setups.push(route.request().postDataJSON());
			return route.fulfill({ json: {} });
		});
		await page.goto("/onboarding");
		await page.getByRole("radio", { name: /^Password/ }).click();

		const submit = page.getByRole("button", { name: "Set password", exact: true });
		await expect(submit).toHaveAttribute("aria-disabled", "true");
		await expect(submit).toHaveAccessibleDescription("Type a password first");
		await page.getByLabel("Password", { exact: true }).fill("a-long-password");
		await expect(submit).not.toHaveAttribute("aria-disabled");
		await page.getByLabel("Password", { exact: true }).fill("");
		await expect(submit).toHaveAttribute("aria-disabled", "true");

		await page.getByRole("button", { name: "Skip for now", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Secure your instance", exact: true })).toHaveCount(0);
		expect(setups).toEqual([{}]);
		expect(pageErrors).toEqual([]);
	});

	test("a provider that needs no key is said to be local", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, {
			"providers.available": [
				{ name: "openai", displayName: "OpenAI", authType: "api-key", configured: false },
				{ name: "ollama", displayName: "Ollama", authType: "api-key", keyOptional: true, configured: false },
			],
		});
		await page.goto("/onboarding");
		expect(await moveToLlmStep(page)).toBeTruthy();
		await expect(providerRow(page, "Ollama").getByText("Local", { exact: true })).toBeVisible();
		await expect(providerRow(page, "Ollama").getByText("API key", { exact: true })).toHaveCount(0);
		await expect(providerRow(page, "OpenAI").getByText("API key", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("remote access says once that a tunnel is on, and why another cannot be", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/tailscale/status", (route) =>
			route.fulfill({ json: { installed: false, tailscale_up: false, mode: "off" } }),
		);
		await page.route("**/api/ngrok/status", (route) =>
			route.fulfill({ json: { enabled: false, authtoken_source: "config" } }),
		);
		await page.route("**/api/ngrok/config", (route) =>
			route.fulfill({ json: { ok: true, status: { enabled: true, public_url: "https://team-gateway.ngrok.app" } } }),
		);
		await page.goto("/onboarding");
		expect(await moveToRemoteAccessStep(page)).toBeTruthy();

		const funnel = page.getByRole("button", { name: "Enable Funnel", exact: true });
		await expect(funnel).toHaveAttribute("aria-disabled", "true");
		await expect(funnel).toHaveAccessibleDescription("Install Tailscale first");
		await expect(page.getByText("Start Tailscale before enabling Funnel.", { exact: true })).toHaveCount(0);
		await expect(page.getByText(/^Funnel can be enabled now/)).toHaveCount(0);

		await page.getByRole("tab", { name: /ngrok/ }).click();
		await expect(page.getByLabel("Authtoken", { exact: true })).toHaveAccessibleDescription(
			/^Leave blank to keep the current token/,
		);
		await page.getByRole("button", { name: "Enable ngrok", exact: true }).click();
		await expect(page.getByRole("button", { name: "Disable ngrok", exact: true })).toBeVisible();
		await expect(page.getByText("ngrok is enabled.", { exact: true })).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("the identity step asks for each missing name beside its field", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/onboarding");
		await page.waitForLoadState("networkidle");
		expect(await moveToChannelStep(page)).toBe(true);
		await page.getByRole("button", { name: "Skip for now", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Set up your identity", exact: true })).toBeVisible();

		await expect(page.getByLabel("Personality", { exact: true })).toHaveAccessibleDescription(/wise owl/);
		await page.getByPlaceholder("e.g. Alice").fill("");
		await page.getByPlaceholder("e.g. Rex").fill("");
		await page.getByRole("button", { name: "Continue", exact: true }).click();
		await expect(page.getByPlaceholder("e.g. Alice")).toBeFocused();
		await expect(page.getByPlaceholder("e.g. Alice")).toHaveAccessibleDescription("Enter your name.");
		await expect(page.getByPlaceholder("e.g. Rex")).toHaveAccessibleDescription("Give your agent a name.");
		expect(pageErrors).toEqual([]);
	});

	test("the summary names the channels, says how they are, and lists the voices that work", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, {
			"channels.status": {
				channels: [
					{ type: "msteams", account_id: "app-1", name: "Team bot", status: "connected" },
					{ type: "telegram", account_id: "home_bot", status: "disconnected" },
				],
			},
			"voice.providers.all": {
				stt: [
					{ id: "whisper", name: "OpenAI Whisper", category: "cloud", available: true, enabled: true },
					{ id: "groq", name: "Groq", category: "cloud", available: false, enabled: true },
				],
				tts: [],
			},
		});
		await page.goto("/onboarding");
		expect(await moveToSummaryStep(page)).toBeTruthy();

		const channels = onboardingCard(page)
			.getByRole("listitem")
			.filter({ has: page.getByText("Channels", { exact: true }) });
		await expect(channels.getByText("Microsoft Teams", { exact: true })).toBeVisible();
		await expect(channels.getByText("Connected", { exact: true })).toBeVisible();
		await expect(channels.getByText("home_bot", { exact: true })).toBeVisible();
		await expect(channels.getByText("Disconnected", { exact: true })).toBeVisible();
		await expect(page.getByText("Speech to text: OpenAI Whisper", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Start chatting", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
