// Ways through the first-run wizard. Its first steps vary with the machine: an import
// to offer, a password to set.

const { expect } = require("./base-test");

const LLM_STEP_HEADING = "Add a model";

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
	await expect(page.getByText("Looking for what can be imported…", { exact: true })).not.toBeVisible({
		timeout: 10_000,
	});
	await expect(page.getByText("Checking the voice providers…", { exact: true })).not.toBeVisible({
		timeout: 10_000,
	});
	await expect(page.getByText("Loading the models…", { exact: true })).not.toBeVisible({
		timeout: 10_000,
	});
	await expect(page.getByText("Loading the summary…", { exact: true })).not.toBeVisible({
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
	const llmLoading = page.getByText("Loading the models…", { exact: true });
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
	const authHeading = page.getByRole("heading", { name: "Protect Antre", exact: true });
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
				const loadingLlms = page.getByText("Loading the models…", { exact: true });
				if (await isVisible(loadingLlms)) return "loading-llm";
				return "transitioning";
			},
			{ timeout: 10_000 },
		)
		.not.toBe("import");
	return true;
}

async function maybeWaitForLlmLoading(page) {
	const loadingLlms = page.getByText("Loading the models…", { exact: true });
	if (!(await isVisible(loadingLlms))) return false;
	await expect(loadingLlms).toHaveCount(0, { timeout: 10_000 });
	return true;
}

async function moveToLlmStep(page) {
	const llmHeading = page.getByRole("heading", { name: LLM_STEP_HEADING });
	// Onboarding step order can vary by environment, and the OpenClaw import step
	// is populated asynchronously after the card first appears. Keep polling until
	// a real pre-LLM step is visible and can advance.
	const deadline = Date.now() + 20_000;
	while (Date.now() < deadline) {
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
		name: "Protect Antre",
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

module.exports = {
	advanceVisibleOnboardingStep,
	clickFirstVisibleButton,
	isVisible,
	LLM_STEP_HEADING,
	moveToChannelStep,
	moveToIdentityStep,
	moveToLlmStep,
	moveToRemoteAccessStep,
	moveToSummaryStep,
	moveToVoiceStep,
	onboardingCard,
	providerRow,
	stepNames,
	waitForOnboardingWsOpen,
};
