const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

async function installConnectorsRpcMock(page) {
	await expect(page.getByRole("heading", { name: "Connectors", exact: true })).toBeVisible();
	await page.waitForFunction(() => Boolean(document.querySelector('script[type="module"][src*="js/app.js"]')));
	await page.evaluate(async () => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		if (!appScript) throw new Error("app.js script not found");
		const appUrl = new URL(appScript.src, window.location.origin).href;
		const markerIndex = appUrl.indexOf("js/app.js");
		if (markerIndex < 0) throw new Error("app.js marker not found");
		const stateModule = await import(`${appUrl.slice(0, markerIndex)}js/state.js`);
		const wsOpen = typeof WebSocket === "undefined" ? 1 : WebSocket.OPEN;
		const now = "2026-08-06T10:00:00Z";
		window.__connectorRpcState = {
			accounts: [],
			datasets: [],
			runs: [],
			items: [],
			requests: [],
			channelSources: [{ channelType: "slack", accountId: "slack-team-1", displayName: "Acme Slack" }],
			calendars: [
				{
					href: "/dav/calendars/alice/work/",
					displayName: "Work",
					color: "#3366ff",
					description: "Team meetings",
					collectionEtag: "etag-work",
					supportsSync: true,
				},
				{
					href: "/dav/calendars/alice/personal/",
					displayName: "Personal",
					supportsSync: false,
				},
			],
		};

		// Keep every mutable contract operation in one dispatcher so request recording and state changes stay atomic.
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the switch mirrors the finalized RPC surface.
		function responseFor(request) {
			const mock = window.__connectorRpcState;
			const params = request.params || {};
			mock.requests.push({ method: request.method, params: structuredClone(params) });
			switch (request.method) {
				case "connectors.available":
					return {
						ok: true,
						payload: {
							connectors: [
								{ kind: "caldav", displayName: "CalDAV" },
								{ kind: "channel_history", displayName: "Channel history" },
								{ kind: "gmail", displayName: "Gmail" },
								{ kind: "himalaya", displayName: "Himalaya" },
							],
						},
					};
				case "connectors.channel_sources.list":
					return { ok: true, payload: { sources: structuredClone(mock.channelSources) } };
				case "connectors.accounts.list":
					return { ok: true, payload: { accounts: structuredClone(mock.accounts) } };
				case "connectors.accounts.add": {
					const shared = {
						id: `account-${mock.accounts.length + 1}`,
						kind: params.kind,
						name: params.name,
						managed: false,
						enabled: params.enabled,
						createdAt: now,
						updatedAt: now,
					};
					let account;
					if (params.kind === "channel_history") {
						account = {
							...shared,
							channelType: params.channelType,
							channelAccountId: params.channelAccountId,
						};
					} else if (params.kind === "gmail") {
						account = { ...shared, credentialSource: "google_workspace" };
					} else if (params.kind === "himalaya") {
						account = {
							...shared,
							himalayaAccountName: params.himalayaAccountName,
							himalayaBackend: params.himalayaBackend,
							credentialSource: "himalaya",
						};
					} else {
						account = {
							...shared,
							serverUrl: params.serverUrl,
							username: params.username,
							timeoutSeconds: params.timeoutSeconds,
							allowInsecureHttp: params.allowInsecureHttp,
							allowPrivateNetwork: params.allowPrivateNetwork,
							hasPassword: Boolean(params.password),
						};
					}
					mock.accounts.push(account);
					return { ok: true, payload: structuredClone(account) };
				}
				case "connectors.accounts.update": {
					const account = mock.accounts.find((candidate) => candidate.id === params.id);
					if (!account) return { ok: false, error: { message: "account not found" } };
					Object.assign(account, { name: params.name, enabled: params.enabled, updatedAt: now });
					if (account.kind === "caldav") {
						Object.assign(account, {
							serverUrl: params.serverUrl,
							username: params.username,
							timeoutSeconds: params.timeoutSeconds,
							allowInsecureHttp: params.allowInsecureHttp,
							allowPrivateNetwork: params.allowPrivateNetwork,
						});
						if (params.password) account.hasPassword = true;
					}
					return { ok: true, payload: structuredClone(account) };
				}
				case "connectors.accounts.remove":
					mock.accounts = mock.accounts.filter((account) => account.id !== params.id);
					mock.datasets = mock.datasets.filter((dataset) => dataset.accountId !== params.id);
					return { ok: true, payload: { removed: true } };
				case "connectors.accounts.test": {
					const kind = mock.accounts.find((account) => account.id === params.id)?.kind;
					if (kind === "channel_history") return { ok: true, payload: { channelReady: true } };
					if (kind === "gmail") {
						return { ok: true, payload: { emailReady: true, emailAddress: "alice@example.test" } };
					}
					if (kind === "himalaya") {
						return {
							ok: true,
							payload: {
								emailReady: true,
								mailboxes: [
									{ id: "INBOX", displayName: "Inbox" },
									{ id: "Archive/2026", displayName: "2026 archive" },
								],
							},
						};
					}
					return { ok: true, payload: { calendars: structuredClone(mock.calendars) } };
				}
				case "connectors.datasets.list":
					return { ok: true, payload: { datasets: structuredClone(mock.datasets) } };
				case "connectors.datasets.compile": {
					const scheduleMinutes = params.overrides?.scheduleMinutes ?? 60;
					return {
						ok: true,
						payload: {
							draft: {
								name: "Calendar archive",
								config: {
									schemaVersion: 1,
									selection: { mode: "all" },
									filters: {
										startDate: "2026-08-01",
										endDate: "2026-12-31",
										acceptedByAccount: true,
									},
								},
								scheduleMinutes,
								projections: { jsonl: true, markdown: true },
								enabled: true,
							},
							summary: "Accepted work events will be kept locally and exported in both formats.",
							warnings: ["New calendars added later will also be included."],
						},
					};
				}
				case "connectors.datasets.add": {
					const account = mock.accounts.find((candidate) => candidate.id === params.accountId);
					const dataset = {
						id: `dataset-${mock.datasets.length + 1}`,
						accountId: params.accountId,
						kind: account?.kind,
						name: params.name,
						instruction: params.instruction,
						config: structuredClone(params.config),
						scheduleMinutes: params.scheduleMinutes,
						projections: structuredClone(params.projections),
						enabled: params.enabled,
						itemCount: 0,
						needsSync: true,
						createdAt: now,
						updatedAt: now,
					};
					mock.datasets.push(dataset);
					return { ok: true, payload: structuredClone(dataset) };
				}
				case "connectors.datasets.update": {
					const dataset = mock.datasets.find((candidate) => candidate.id === params.id);
					if (!dataset) return { ok: false, error: { message: "dataset not found" } };
					Object.assign(dataset, {
						name: params.name,
						instruction: params.instruction,
						config: structuredClone(params.config),
						scheduleMinutes: params.scheduleMinutes,
						projections: structuredClone(params.projections),
						enabled: params.enabled,
						needsSync: true,
						updatedAt: now,
					});
					return { ok: true, payload: structuredClone(dataset) };
				}
				case "connectors.datasets.remove":
					mock.datasets = mock.datasets.filter((dataset) => dataset.id !== params.id);
					mock.runs = mock.runs.filter((run) => run.datasetId !== params.id);
					mock.items = mock.items.filter((item) => item.datasetId !== params.id);
					return { ok: true, payload: { removed: true } };
				case "connectors.datasets.sync": {
					const dataset = mock.datasets.find((candidate) => candidate.id === params.id);
					if (!dataset) return { ok: false, error: { message: "dataset not found" } };
					const run = {
						id: `run-${mock.runs.length + 1}`,
						datasetId: dataset.id,
						status: "succeeded",
						startedAt: now,
						finishedAt: "2026-08-06T10:00:03Z",
						upserted: 1,
						deleted: 0,
						active: 1,
					};
					mock.runs.unshift(run);
					dataset.itemCount = 1;
					dataset.lastSyncAt = run.finishedAt;
					dataset.nextSyncAt = "2026-08-06T11:00:03Z";
					dataset.needsSync = false;
					mock.items = [
						{
							id: "item-1",
							datasetId: dataset.id,
							remoteId: dataset.kind === "channel_history" ? "message-1" : "event-1",
							kind: dataset.kind === "channel_history" ? "channel_message" : "event",
							remoteVersion: "v1",
							occurredAt: "2026-08-07T09:00:00Z",
							updatedAt: now,
							bodyJson:
								dataset.kind === "channel_history"
									? { text: "Please escalate this support issue", author: "U123" }
									: { summary: "Planning review", attendees: ["Alice", "Bob"] },
							contentHash: "hash-1",
							createdAt: now,
							storedAt: now,
						},
					];
					return { ok: true, payload: structuredClone(run) };
				}
				case "connectors.runs.list":
					return {
						ok: true,
						payload: {
							runs: structuredClone(
								mock.runs.filter((run) => run.datasetId === params.datasetId).slice(0, params.limit),
							),
						},
					};
				case "connectors.items.query":
					return {
						ok: true,
						payload: {
							items: structuredClone(
								mock.items
									.filter((item) => item.datasetId === params.datasetId)
									.slice(params.offset, params.offset + params.limit),
							),
						},
					};
				default:
					return { ok: true, payload: {} };
			}
		}

		stateModule.setWs({
			readyState: wsOpen,
			send(raw) {
				const request = JSON.parse(raw || "{}");
				const resolver = stateModule.pending[request.id];
				if (!resolver) return;
				resolver(responseFor(request));
				delete stateModule.pending[request.id];
			},
		});
		stateModule.setConnected(true);
	});
	await page.getByRole("button", { name: "Refresh", exact: true }).click();
	for (const source of ["CalDAV calendar", "Gmail", "Himalaya email"]) {
		await expect(sourceCard(page, source)).toBeEnabled();
	}
}

/** One of the cards that add a connection. */
const sourceCard = (page, title) =>
	page
		.getByRole("group", { name: "Add a connection", exact: true })
		.getByRole("button")
		.filter({ has: page.getByText(title, { exact: true }) });

const NOW = "2026-08-06T10:00:00Z";
const CALENDAR = {
	id: "calendar",
	kind: "caldav",
	name: "Team calendar",
	serverUrl: "https://cal.example.test/",
	username: "team@example.test",
	timeoutSeconds: 30,
	allowInsecureHttp: false,
	allowPrivateNetwork: false,
	hasPassword: true,
	managed: false,
	enabled: true,
	createdAt: NOW,
	updatedAt: NOW,
};
const DATASET = {
	id: "dataset-1",
	accountId: "calendar",
	kind: "caldav",
	name: "Archives",
	instruction: "Keep all calendars",
	config: { schemaVersion: 1, selection: { mode: "all" }, filters: { acceptedByAccount: false } },
	scheduleMinutes: 60,
	projections: { jsonl: true, markdown: false },
	enabled: true,
	itemCount: 1234,
	needsSync: false,
	createdAt: NOW,
	updatedAt: NOW,
};
/** What the page reads first, for a server that has nothing yet. */
const CONNECTOR_ANSWERS = {
	"connectors.available": {
		connectors: ["caldav", "channel_history", "gmail", "himalaya"].map((kind) => ({ kind, displayName: kind })),
	},
	"connectors.accounts.list": { accounts: [] },
	"connectors.datasets.list": { datasets: [] },
	"connectors.channel_sources.list": {
		sources: [{ channelType: "slack", accountId: "slack-team-1", displayName: "Acme Slack" }],
	},
};

const rowNamed = (page, name) =>
	page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });

test.describe("Settings > Connectors", () => {
	test("hides connector settings when the server feature is disabled", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => {
			let gonValue = { connectors_enabled: false };
			Object.defineProperty(window, "__ANTRE__", {
				configurable: true,
				get() {
					return gonValue;
				},
				set(value) {
					gonValue = { ...(value || {}), connectors_enabled: false };
				},
			});
		});

		await navigateAndWait(page, "/settings/connectors");
		await expect(page).toHaveURL(/\/settings\/profile$/);
		await expect(page.locator('.settings-nav-item[data-section="connectors"]')).toHaveCount(0);

		await page.keyboard.press("Control+k");
		await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("caldav");
		await expect(
			page.getByRole("dialog", { name: "Command palette" }).getByRole("option", { name: "Connectors" }),
		).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("manages CalDAV connections, datasets, previews, and activity", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const password = "correct-horse-private-secret";
		await navigateAndWait(page, "/settings/connectors");
		await expect(page).toHaveURL(/\/settings\/connectors$/);
		await waitForWsConnected(page);
		await installConnectorsRpcMock(page);

		await sourceCard(page, "CalDAV calendar").click();
		let modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Add a CalDAV connection", exact: true }),
		});
		await modal.getByLabel("Connection name", { exact: true }).fill("Work CalDAV");
		await modal.getByLabel("Server URL", { exact: true }).fill("https://cal.example.test/dav");
		await modal.getByLabel("Username", { exact: true }).fill("alice@example.test");
		await modal.getByLabel("Password", { exact: true }).fill(password);
		await modal.getByText("Network settings", { exact: true }).click();
		await modal.getByLabel("Timeout (seconds)", { exact: true }).fill("301");
		await modal.getByRole("button", { name: "Add the connection", exact: true }).click();
		await expect(
			modal.getByText("Enter a timeout from 1 to 300 seconds, as a whole number.", { exact: true }),
		).toBeVisible();
		await modal.getByLabel("Timeout (seconds)", { exact: true }).fill("45");
		await modal.getByRole("button", { name: "Add the connection", exact: true }).click();

		const accountCard = rowNamed(page, "Work CalDAV");
		await expect(accountCard).toBeVisible();
		await expect(accountCard.getByText("https://cal.example.test/dav", { exact: true })).toBeVisible();
		await expect(accountCard).toContainText("alice@example.test · Password saved · Timeout 45s");
		expect(await page.evaluate((secret) => document.documentElement.innerHTML.includes(secret), password)).toBe(false);

		await accountCard.getByRole("button", { name: "Test the connection", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Connection test", exact: true }),
		});
		await expect(modal.getByText("The connection works: 2 calendars found.", { exact: true })).toBeVisible();
		await expect(modal.getByText("Work", { exact: true })).toBeVisible();
		await expect(modal.getByText("Personal", { exact: true })).toBeVisible();
		await expect(modal.getByText("Syncs only what changed", { exact: true })).toBeVisible();
		await modal.getByRole("button", { name: "Close", exact: true }).first().click();

		await page.getByRole("tab", { name: "Datasets", exact: true }).click();
		await page.getByRole("button", { name: "Create a dataset", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Create a calendar dataset", exact: true }),
		});
		await expect(modal.getByRole("radio", { name: /Work CalDAV/ })).toBeChecked();
		const instruction =
			"Keep accepted events from every work calendar between August and December, sync hourly, and export JSONL and Markdown.";
		const revisedInstruction = `${instruction} Include calendars added later.`;
		const saveDataset = modal.getByRole("button", { name: "Create the dataset", exact: true });
		await expect(saveDataset).toBeDisabled();
		await modal.getByLabel("What should Antre keep here?", { exact: true }).fill(instruction);
		await expect(modal.getByText("Examples", { exact: true })).toBeVisible();
		await modal.getByText("Settings in JSON", { exact: true }).click();
		const overrides = modal.getByLabel("Settings that win over the request (JSON)", { exact: true });
		await overrides.fill("[]");
		await modal.getByRole("button", { name: "Check the request", exact: true }).click();
		await expect(
			modal.getByText("Enter one valid JSON object in the settings in JSON.", { exact: true }),
		).toBeVisible();
		expect(
			await page.evaluate(
				() =>
					window.__connectorRpcState.requests.filter((request) => request.method === "connectors.datasets.compile")
						.length,
			),
		).toBe(0);

		await overrides.fill('{"scheduleMinutes":60}');
		await modal.getByRole("button", { name: "Check the request", exact: true }).click();
		const compiledPreview = modal.getByLabel("What Antre will keep", { exact: true });
		await expect(compiledPreview).toContainText("Accepted work events will be kept locally");
		await expect(compiledPreview).toContainText("Calendar archive");
		await expect(compiledPreview).toContainText("All calendars");
		await expect(compiledPreview).toContainText("From Aug 1, 2026 to Dec 31, 2026 (not included)");
		await expect(compiledPreview).toContainText("Only those this account accepted");
		await expect(compiledPreview).toContainText("Synced every 60 minutes");
		await expect(compiledPreview).toContainText("JSONL, Markdown");
		await expect(compiledPreview).toContainText("Enabled");
		await expect(compiledPreview).toContainText("New calendars added later will also be included.");
		await expect(saveDataset).toBeEnabled();
		const firstCompileRequest = await page.evaluate(() =>
			window.__connectorRpcState.requests.find((request) => request.method === "connectors.datasets.compile"),
		);
		expect(firstCompileRequest.params).toEqual({
			accountId: "account-1",
			instruction,
			overrides: { scheduleMinutes: 60 },
		});

		await modal.getByLabel("What should Antre keep here?", { exact: true }).fill(revisedInstruction);
		await expect(saveDataset).toBeDisabled();
		await expect(
			compiledPreview.getByText("The request changed: check it again before you save.", { exact: true }),
		).toBeVisible();
		await modal.getByRole("button", { name: "Check the request", exact: true }).click();
		await expect(saveDataset).toBeEnabled();
		await overrides.fill('{"scheduleMinutes":90}');
		await expect(saveDataset).toBeDisabled();
		await modal.getByRole("button", { name: "Check the request", exact: true }).click();
		await expect(compiledPreview).toContainText("Synced every 90 minutes");
		await modal.getByRole("button", { name: "Create the dataset", exact: true }).click();

		const datasetCard = rowNamed(page, "Calendar archive");
		await expect(datasetCard).toContainText("Synced every 90 minutes");
		await expect(datasetCard.getByText("To sync", { exact: true })).toBeVisible();
		const addDatasetRequest = await page.evaluate(() =>
			window.__connectorRpcState.requests.find((request) => request.method === "connectors.datasets.add"),
		);
		expect(addDatasetRequest.params).toEqual({
			accountId: "account-1",
			instruction: revisedInstruction,
			name: "Calendar archive",
			config: {
				schemaVersion: 1,
				selection: { mode: "all" },
				filters: { startDate: "2026-08-01", endDate: "2026-12-31", acceptedByAccount: true },
			},
			scheduleMinutes: 90,
			projections: { jsonl: true, markdown: true },
			enabled: true,
		});

		await datasetCard.getByRole("button", { name: "Edit", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Edit the calendar dataset", exact: true }),
		});
		await expect(modal.getByLabel("What should Antre keep here?", { exact: true })).toHaveValue(revisedInstruction);
		await expect(modal.getByText("These are the settings saved now.", { exact: true })).toBeVisible();
		await expect(modal.getByRole("button", { name: "Save the dataset", exact: true })).toBeDisabled();
		await modal.getByRole("button", { name: "Check the request", exact: true }).click();
		await modal.getByRole("button", { name: "Save the dataset", exact: true }).click();
		const editCompileRequest = await page.evaluate(() =>
			window.__connectorRpcState.requests.findLast((request) => request.method === "connectors.datasets.compile"),
		);
		expect(editCompileRequest.params).toEqual({
			accountId: "account-1",
			datasetId: "dataset-1",
			instruction: revisedInstruction,
		});
		const updateDatasetRequest = await page.evaluate(() =>
			window.__connectorRpcState.requests.findLast((request) => request.method === "connectors.datasets.update"),
		);
		expect(updateDatasetRequest.params.instruction).toBe(revisedInstruction);

		await datasetCard.getByRole("button", { name: "Sync now", exact: true }).click();
		await expect(datasetCard).toContainText(/(^|[^\d])1 item · /);
		await expect(datasetCard.getByText("To sync", { exact: true })).toHaveCount(0);
		await datasetCard.getByRole("button", { name: "Preview", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Dataset preview", exact: true }),
		});
		await expect(modal.getByRole("group", { name: /^Event · / })).toContainText("Planning review");
		const itemQuery = await page.evaluate(() =>
			window.__connectorRpcState.requests.find((request) => request.method === "connectors.items.query"),
		);
		expect(itemQuery.params).toEqual({ datasetId: "dataset-1", limit: 25, offset: 0, includeDeleted: false });
		await modal.getByRole("button", { name: "Close", exact: true }).first().click();

		await page.getByRole("tab", { name: "Activity", exact: true }).click();
		await expect(page.getByLabel("Dataset", { exact: true })).toHaveValue("dataset-1");
		await expect(page.getByText("Succeeded", { exact: true })).toBeVisible();
		await expect(page.getByText("1 added or changed, 0 deleted, 1 in total", { exact: true })).toBeVisible();

		await page.getByRole("tab", { name: "Connections", exact: true }).click();
		const renamedAccountCard = rowNamed(page, "Work CalDAV");
		await renamedAccountCard.getByRole("button", { name: "Edit", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Edit the CalDAV connection", exact: true }),
		});
		await expect(modal.getByLabel("Password", { exact: true })).toHaveValue("");
		await modal.getByLabel("Connection name", { exact: true }).fill("Work CalDAV updated");
		await modal.getByRole("button", { name: "Save the connection", exact: true }).click();
		await expect(rowNamed(page, "Work CalDAV updated")).toBeVisible();
		const updateRequest = await page.evaluate(() =>
			window.__connectorRpcState.requests.findLast((request) => request.method === "connectors.accounts.update"),
		);
		expect(updateRequest.params).not.toHaveProperty("password");

		await page.getByRole("tab", { name: "Datasets", exact: true }).click();
		await rowNamed(page, "Calendar archive").getByRole("button", { name: "Delete", exact: true }).click();
		modal = page.getByRole("alertdialog", {
			name: "Delete the dataset “Calendar archive”?",
			exact: true,
		});
		await expect(modal).toContainText("The only item it keeps here and its exported files are deleted.");
		await modal.getByRole("button", { name: "Delete the dataset", exact: true }).click();
		await expect(page.getByText("No datasets yet", { exact: true })).toBeVisible();

		await page.getByRole("tab", { name: "Connections", exact: true }).click();
		await rowNamed(page, "Work CalDAV updated").getByRole("button", { name: "Delete", exact: true }).click();
		modal = page.getByRole("alertdialog", { name: "Delete the connection “Work CalDAV updated”?", exact: true });
		await expect(modal).toContainText("Antre forgets how to reach this source.");
		await modal.getByRole("button", { name: "Delete the connection", exact: true }).click();
		await expect(page.getByText("No connections yet", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("creates and syncs a bounded Slack thread dataset without compiling", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/connectors");
		await waitForWsConnected(page);
		await installConnectorsRpcMock(page);

		await sourceCard(page, "Channel history").click();
		let modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Add a channel history connection", exact: true }),
		});
		await modal.getByLabel("Connection name", { exact: true }).fill("Support Slack");
		await expect(modal.getByRole("radio", { name: /Acme Slack/ })).toBeChecked();
		await modal.getByRole("button", { name: "Add the connection", exact: true }).click();

		const accountCard = rowNamed(page, "Support Slack");
		await expect(accountCard).toContainText("Acme Slack · Slack · slack-team-1");
		await accountCard.getByRole("button", { name: "Test the connection", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Connection test", exact: true }),
		});
		await expect(modal.getByText("The connection works: its messages can be synced.", { exact: true })).toBeVisible();
		await modal.getByRole("button", { name: "Close", exact: true }).first().click();

		await page.getByRole("tab", { name: "Datasets", exact: true }).click();
		await page.getByRole("button", { name: "Create a dataset", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Create a channel history dataset", exact: true }),
		});
		await expect(modal.getByText(/the IDs your service gives to the channel and the thread/)).toBeVisible();
		await modal.getByLabel("Dataset name", { exact: true }).fill("Escalation thread");
		await modal.getByLabel("Channel or conversation ID", { exact: true }).fill("C0123456789");
		await modal.getByLabel("Thread or first message ID", { exact: true }).fill("1722942000.123456");
		await modal.getByLabel("Message limit", { exact: true }).fill("201");
		await modal.getByLabel("Interval (minutes)", { exact: true }).fill("15");
		await modal.getByRole("button", { name: "Create the dataset", exact: true }).click();
		await expect(
			modal.getByText("Enter a message limit from 1 to 200, as a whole number.", { exact: true }),
		).toBeVisible();
		await modal.getByLabel("Message limit", { exact: true }).fill("25");
		await modal.getByRole("button", { name: "Create the dataset", exact: true }).click();

		const compileRequests = await page.evaluate(
			() =>
				window.__connectorRpcState.requests.filter((request) => request.method === "connectors.datasets.compile")
					.length,
		);
		expect(compileRequests).toBe(0);
		const addDatasetRequest = await page.evaluate(() =>
			window.__connectorRpcState.requests.find((request) => request.method === "connectors.datasets.add"),
		);
		expect(addDatasetRequest.params).toEqual({
			accountId: "account-1",
			instruction: "Keep up to 25 messages from channel C0123456789 in thread 1722942000.123456.",
			name: "Escalation thread",
			config: {
				schemaVersion: 1,
				channelId: "C0123456789",
				threadId: "1722942000.123456",
				limit: 25,
			},
			scheduleMinutes: 15,
			projections: { jsonl: true, markdown: true },
			enabled: true,
		});

		const datasetCard = rowNamed(page, "Escalation thread");
		await expect(datasetCard).toContainText("Channel C0123456789 · thread 1722942000.123456 · up to 25 messages");
		await datasetCard.getByRole("button", { name: "Sync now", exact: true }).click();
		await expect(datasetCard).toContainText(/(^|[^\d])1 item · /);
		await datasetCard.getByRole("button", { name: "Preview", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Dataset preview", exact: true }),
		});
		await expect(modal.getByRole("group", { name: /^Message · / })).toContainText("Please escalate this support issue");
		expect(pageErrors).toEqual([]);
	});

	test("adds and tests Gmail and Himalaya email connections", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/connectors");
		await waitForWsConnected(page);
		await installConnectorsRpcMock(page);

		await sourceCard(page, "Gmail").click();
		let modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Add a Gmail connection", exact: true }),
		});
		await expect(
			modal.getByText(
				"Antre reads Gmail with the Google Workspace authorization it already has. This authorization is not copied.",
				{ exact: true },
			),
		).toBeVisible();
		await expect(modal.getByLabel("Username", { exact: true })).toHaveCount(0);
		await expect(modal.getByLabel("Password", { exact: true })).toHaveCount(0);
		await expect(modal.locator('input[type="password"]')).toHaveCount(0);
		await modal.getByLabel("Connection name", { exact: true }).fill("Primary Gmail");
		await modal.getByRole("button", { name: "Add the connection", exact: true }).click();

		const gmailCard = rowNamed(page, "Primary Gmail");
		await expect(gmailCard).toBeVisible();
		await expect(gmailCard.getByText("Gmail", { exact: true })).toBeVisible();
		await expect(gmailCard.getByText("Google Workspace authorization", { exact: true })).toBeVisible();

		await sourceCard(page, "Himalaya email").click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Add a Himalaya connection", exact: true }),
		});
		await modal.getByLabel("Connection name", { exact: true }).fill("Archive Mail");
		await modal.getByLabel("Himalaya account name", { exact: true }).fill("archive-work");
		await modal.getByLabel("Where Himalaya reads the mail", { exact: true }).selectOption("jmap");
		await modal.getByRole("button", { name: "Add the connection", exact: true }).click();

		const himalayaCard = rowNamed(page, "Archive Mail");
		await expect(himalayaCard).toBeVisible();
		await expect(himalayaCard.getByText("Himalaya", { exact: true })).toBeVisible();
		await expect(himalayaCard.getByText("Account archive-work · JMAP", { exact: true })).toBeVisible();

		const addAccountRequests = await page.evaluate(() =>
			window.__connectorRpcState.requests.filter((request) => request.method === "connectors.accounts.add"),
		);
		expect(addAccountRequests.map((request) => request.params)).toEqual([
			{ kind: "gmail", name: "Primary Gmail", enabled: true },
			{
				kind: "himalaya",
				name: "Archive Mail",
				himalayaAccountName: "archive-work",
				himalayaBackend: "jmap",
				enabled: true,
			},
		]);

		await gmailCard.getByRole("button", { name: "Test the connection", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Connection test", exact: true }),
		});
		await expect(modal.getByText("The connection works for alice@example.test.", { exact: true })).toBeVisible();
		await modal.getByRole("button", { name: "Close", exact: true }).first().click();

		await himalayaCard.getByRole("button", { name: "Test the connection", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Connection test", exact: true }),
		});
		await expect(modal.getByText("The connection works: its messages can be synced.", { exact: true })).toBeVisible();
		await expect(modal.getByText("Inbox", { exact: true })).toBeVisible();
		await expect(modal.getByText("2026 archive", { exact: true })).toBeVisible();
		await modal.getByRole("button", { name: "Close", exact: true }).first().click();

		expect(pageErrors).toEqual([]);
	});

	test("creates direct Gmail and Himalaya email datasets", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/connectors");
		await waitForWsConnected(page);
		await installConnectorsRpcMock(page);
		await page.evaluate(() => {
			const now = "2026-08-06T10:00:00Z";
			window.__connectorRpcState.accounts = [
				{
					id: "gmail-account",
					kind: "gmail",
					name: "Primary Gmail",
					credentialSource: "google_workspace",
					managed: false,
					enabled: true,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: "himalaya-account",
					kind: "himalaya",
					name: "Archive Mail",
					himalayaAccountName: "archive-work",
					himalayaBackend: "jmap",
					credentialSource: "himalaya",
					managed: false,
					enabled: true,
					createdAt: now,
					updatedAt: now,
				},
			];
		});
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await page.getByRole("tab", { name: "Datasets", exact: true }).click();

		await page.getByRole("button", { name: "Create a dataset", exact: true }).click();
		let modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Create an email dataset", exact: true }),
		});
		await expect(modal).toBeVisible();
		const gmailAccount = modal.getByRole("radio", { name: "Primary Gmail", exact: true });
		await expect(gmailAccount).toBeChecked();
		await expect(gmailAccount).toHaveAccessibleDescription("Google Workspace authorization");
		await modal.getByLabel("Dataset name", { exact: true }).fill("Priority Gmail");
		await modal.getByLabel("Search", { exact: true }).fill("from:alerts@example.test is:unread");
		await modal.getByLabel("Message limit", { exact: true }).fill("40");
		await modal.getByLabel("Keep the text of the messages, cut when it is very long", { exact: true }).uncheck();
		await modal.getByRole("button", { name: "Create the dataset", exact: true }).click();

		const gmailDatasetCard = rowNamed(page, "Priority Gmail");
		await expect(gmailDatasetCard).toContainText("Search “from:alerts@example.test is:unread” · up to 40 messages");

		await page.getByRole("button", { name: "Create a dataset", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Create an email dataset", exact: true }),
		});
		const himalayaAccount = modal.getByRole("radio", { name: "Archive Mail", exact: true });
		await expect(himalayaAccount).toHaveAccessibleDescription("Account archive-work · JMAP");
		await himalayaAccount.click();
		await expect(himalayaAccount).toBeChecked();
		await modal.getByLabel("Dataset name", { exact: true }).fill("Invoice Archive");
		await modal.getByLabel("Mailboxes", { exact: true }).fill("INBOX\nArchive, 2026");
		await modal.getByLabel("Search", { exact: true }).fill("subject:invoice");
		await modal.getByLabel("Message limit", { exact: true }).fill("125");
		await modal.getByLabel("Keep the text of the messages, cut when it is very long", { exact: true }).check();
		await modal.getByRole("button", { name: "Create the dataset", exact: true }).click();

		const himalayaDatasetCard = rowNamed(page, "Invoice Archive");
		await expect(himalayaDatasetCard).toContainText("Mailboxes INBOX, Archive, 2026 · up to 125 messages");

		const addDatasetRequests = await page.evaluate(() =>
			window.__connectorRpcState.requests.filter((request) => request.method === "connectors.datasets.add"),
		);
		expect(addDatasetRequests).toHaveLength(2);
		const [{ params: gmailParams }, { params: himalayaParams }] = addDatasetRequests;
		expect(gmailParams.instruction).toEqual(expect.any(String));
		expect(gmailParams).toEqual({
			accountId: "gmail-account",
			instruction: gmailParams.instruction,
			name: "Priority Gmail",
			config: {
				schemaVersion: 1,
				query: "from:alerts@example.test is:unread",
				maxMessages: 40,
				includeBody: false,
			},
			scheduleMinutes: null,
			projections: { jsonl: true, markdown: true },
			enabled: true,
		});
		expect(himalayaParams.instruction).toEqual(expect.any(String));
		expect(himalayaParams).toEqual({
			accountId: "himalaya-account",
			instruction: himalayaParams.instruction,
			name: "Invoice Archive",
			config: {
				schemaVersion: 1,
				mailboxIds: ["INBOX", "Archive, 2026"],
				query: "subject:invoice",
				maxMessages: 125,
				includeBodies: true,
			},
			scheduleMinutes: null,
			projections: { jsonl: true, markdown: true },
			enabled: true,
		});
		const compileRequestCount = await page.evaluate(
			() =>
				window.__connectorRpcState.requests.filter((request) => request.method === "connectors.datasets.compile")
					.length,
		);
		expect(compileRequestCount).toBe(0);

		await page.evaluate(() => {
			window.__connectorRpcState.accounts.find((account) => account.id === "himalaya-account").himalayaBackend =
				"gmail";
		});
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await page.getByRole("button", { name: "Create a dataset", exact: true }).click();
		modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Create an email dataset", exact: true }),
		});
		const gmailApi = modal.getByRole("radio", { name: "Archive Mail", exact: true });
		await expect(gmailApi).toHaveAccessibleDescription("Account archive-work · Gmail API");
		await gmailApi.click();
		await expect(modal.getByLabel("Search", { exact: true })).toHaveCount(0);
		await modal.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(pageErrors).toEqual([]);
	});

	test("protects config-managed connections and disabled datasets", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/connectors");
		await waitForWsConnected(page);
		await installConnectorsRpcMock(page);
		await page.evaluate(() => {
			const now = "2026-08-06T10:00:00Z";
			window.__connectorRpcState.accounts = [
				{
					id: "managed-account",
					kind: "caldav",
					name: "Configured calendar",
					serverUrl: "https://calendar.example.test",
					username: "managed@example.test",
					timeoutSeconds: 45,
					allowInsecureHttp: false,
					allowPrivateNetwork: false,
					hasPassword: false,
					managed: true,
					enabled: false,
					createdAt: now,
					updatedAt: now,
				},
			];
			window.__connectorRpcState.datasets = [
				{
					id: "managed-dataset",
					accountId: "managed-account",
					kind: "caldav",
					name: "Configured archive",
					instruction: "Keep all calendars",
					config: { schemaVersion: 1, selection: { mode: "all" }, filters: { acceptedByAccount: false } },
					projections: { jsonl: false, markdown: false },
					enabled: true,
					itemCount: 0,
					needsSync: true,
					createdAt: now,
					updatedAt: now,
				},
			];
		});
		await page.getByRole("button", { name: "Refresh", exact: true }).click();

		const accountCard = rowNamed(page, "Configured calendar");
		await expect(accountCard.getByText("From antre.toml", { exact: true })).toBeVisible();
		await expect(accountCard.getByRole("button", { name: "Test the connection", exact: true })).toBeDisabled();
		await expect(accountCard.getByRole("button", { name: "Delete", exact: true })).toBeDisabled();
		await expect(
			accountCard.getByRole("button", { name: "Test the connection", exact: true }),
		).toHaveAccessibleDescription("Enable the connection first");
		await accountCard.getByRole("button", { name: "Edit", exact: true }).click();
		const modal = page.getByRole("dialog").filter({
			has: page.getByRole("heading", { name: "Edit the CalDAV connection", exact: true }),
		});
		await expect(modal.getByText(/comes from antre\.toml: change its account there/)).toBeVisible();
		for (const value of ["Configured calendar", "https://calendar.example.test", "managed@example.test", "45"]) {
			await expect(modal.getByText(value, { exact: true })).toBeVisible();
		}
		await expect(modal.getByRole("textbox")).toHaveCount(0);
		await expect(modal.getByRole("spinbutton")).toHaveCount(0);
		await expect(modal.getByRole("checkbox")).toHaveCount(2);
		await modal.getByLabel("Allow addresses of the local network", { exact: true }).check();
		await modal.getByRole("button", { name: "Save the connection", exact: true }).click();
		const updateRequest = await page.evaluate(() =>
			window.__connectorRpcState.requests.findLast((request) => request.method === "connectors.accounts.update"),
		);
		expect(updateRequest.params.allowPrivateNetwork).toBe(true);
		expect(updateRequest.params).not.toHaveProperty("password");

		await page.getByRole("tab", { name: "Datasets", exact: true }).click();
		const datasetCard = rowNamed(page, "Configured archive");
		const syncNow = datasetCard.getByRole("button", { name: "Sync now", exact: true });
		await expect(syncNow).toBeDisabled();
		await expect(syncNow).toHaveAccessibleDescription("Enable its connection first");
		expect(pageErrors).toEqual([]);
	});

	test("a page that cannot be read says so once, shows no counts and is read again on request", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const answers = { ...CONNECTOR_ANSWERS, "connectors.accounts.list": { __error: "the database is locked" } };
		await mockRpcs(page, {
			...answers,
			"connectors.accounts.list": () => answers["connectors.accounts.list"],
		});
		await navigateAndWait(page, "/settings/connectors");

		const panel = page.getByRole("tabpanel");
		const problem = page.locator("#pageContent").getByRole("alert");
		await expect(problem).toHaveCount(1);
		await expect(problem).toContainText("Could not read the connectors");
		await expect(problem).toContainText("the database is locked");
		await expect(page.getByRole("tab", { name: "Connections", exact: true })).toHaveText("Connections");
		await expect(panel.getByText("No connections yet", { exact: true })).toHaveCount(0);
		await expect(panel.getByRole("group", { name: "Add a connection", exact: true })).toHaveCount(0);

		answers["connectors.accounts.list"] = { accounts: [CALENDAR] };
		await problem.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(rowNamed(page, CALENDAR.name)).toBeVisible();
		await expect(problem).toHaveCount(0);
		await expect(page.getByRole("tab", { name: /^Connections/ })).toHaveText("Connections1");
		expect(pageErrors).toEqual([]);
	});

	test("a source that cannot be added says what is missing", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, {
			...CONNECTOR_ANSWERS,
			"connectors.available": { connectors: CONNECTOR_ANSWERS["connectors.available"].connectors.slice(0, 3) },
			"connectors.channel_sources.list": { sources: [] },
		});
		await navigateAndWait(page, "/settings/connectors");

		await expect(page.getByText("No connections yet", { exact: true })).toBeVisible();
		await expect(sourceCard(page, "CalDAV calendar")).toBeEnabled();
		await expect(sourceCard(page, "Channel history")).toBeDisabled();
		await expect(sourceCard(page, "Channel history")).toContainText("in Settings › Channels first");
		await expect(sourceCard(page, "Himalaya email")).toBeDisabled();
		await expect(sourceCard(page, "Himalaya email")).toContainText("Not included in this version of Antre.");

		await page.getByRole("tab", { name: /^Datasets/ }).click();
		await expect(page.getByText(/Add a connection first\./)).toBeVisible();
		await page.getByRole("button", { name: "Go to connections", exact: true }).click();
		await expect(sourceCard(page, "Gmail")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a connection that was saved is not added again when the list cannot be read", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = false;
		const { params } = await mockRpcs(page, {
			...CONNECTOR_ANSWERS,
			"connectors.accounts.list": () => (locked ? { __error: "the database is locked" } : { accounts: [] }),
			"connectors.accounts.add": () => {
				locked = true;
				return { account: {} };
			},
		});
		await navigateAndWait(page, "/settings/connectors");
		await sourceCard(page, "Gmail").click();
		const dialog = page.getByRole("dialog", { name: "Add a Gmail connection", exact: true });
		await dialog.getByLabel("Connection name", { exact: true }).fill("Primary Gmail");
		await dialog.getByRole("button", { name: "Add the connection", exact: true }).click();

		await expect(dialog).toHaveCount(0);
		await expect(page.getByText("The change was saved, but the list could not be read again.")).toBeVisible();
		expect(params("connectors.accounts.add")).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("the page speaks the language of the reader, and a removal says what goes with it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { params } = await mockRpcs(page, {
			...CONNECTOR_ANSWERS,
			"connectors.accounts.list": { accounts: [{ ...CALENDAR, allowInsecureHttp: true, hasPassword: false }] },
			"connectors.datasets.list": {
				datasets: [DATASET, { ...DATASET, id: "dataset-2", name: "Réunions", itemCount: 0 }],
			},
			"connectors.datasets.remove": {},
		});
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/settings/connectors");

		const connection = rowNamed(page, CALENDAR.name);
		await expect(connection).toContainText("ActivéeCalDAVMot de passe manquantHTTP autorisé");
		const test = connection.getByRole("button", { name: "Tester la connexion", exact: true });
		await expect(test).toBeDisabled();
		await expect(test).toHaveAccessibleDescription("Saisissez d’abord son mot de passe");
		await connection.getByRole("button", { name: "Supprimer", exact: true }).click();
		let question = page.getByRole("alertdialog", {
			name: /^Supprimer la connexion «\sTeam calendar\s»\s\?$/,
		});
		await expect(question).toContainText("Ses 2 jeux de données sont supprimés aussi");
		await question.getByRole("button", { name: "Annuler", exact: true }).click();

		await page.getByRole("tab", { name: /^Jeux de données/ }).click();
		await rowNamed(page, "Réunions").getByRole("button", { name: "Supprimer", exact: true }).click();
		question = page.getByRole("alertdialog", { name: /Réunions/ });
		await expect(question).toContainText(
			"Il ne contient aucun élément. Ses réglages et ses éventuels fichiers exportés",
		);
		await question.getByRole("button", { name: "Annuler", exact: true }).click();
		const dataset = rowNamed(page, "Archives");
		await expect(dataset).toContainText(/1\s234 éléments · Synchronisé toutes les 60 minutes/);
		await dataset.getByRole("button", { name: "Supprimer", exact: true }).click();
		question = page.getByRole("alertdialog", { name: /Archives/ });
		await expect(question).toContainText(/Les 1\s234 éléments gardés ici et les fichiers exportés sont supprimés\./);
		expect(params("connectors.datasets.remove")).toEqual([]);
		await question.getByRole("button", { name: "Supprimer le jeu de données", exact: true }).click();
		await expect.poll(() => params("connectors.datasets.remove")).toEqual([{ id: "dataset-1" }]);
		expect(pageErrors).toEqual([]);
	});

	test("the refresh of the page also reads the latest syncs again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runs = [];
		await mockRpcs(page, {
			...CONNECTOR_ANSWERS,
			"connectors.accounts.list": { accounts: [CALENDAR] },
			"connectors.datasets.list": { datasets: [DATASET] },
			"connectors.runs.list": () => ({ runs }),
		});
		await navigateAndWait(page, "/settings/connectors/activity");
		await expect(page.getByText("This dataset was never synced", { exact: true })).toBeVisible();

		runs.push({
			id: "run-7",
			datasetId: "dataset-1",
			status: "running",
			startedAt: NOW,
			upserted: 0,
			deleted: 0,
			active: 1234,
		});
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await expect(page.getByText("Run run-7", { exact: true })).toBeVisible();
		await expect(page.getByText("0 added or changed, 0 deleted, 1,234 in total", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("command palette finds the connectors settings entry by CalDAV keyword", async ({ page }) => {
		await navigateAndWait(page, "/settings/profile");
		await page.keyboard.press("Control+k");
		await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("caldav");
		const item = page.getByRole("dialog", { name: "Command palette" }).getByRole("option", { name: "Connectors" });
		await expect(item).toBeVisible();
		await item.click();
		await expect(page).toHaveURL(/\/settings\/connectors$/);
		await expect(page.getByRole("heading", { name: "Connectors", exact: true })).toBeVisible();
	});
});
