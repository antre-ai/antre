// Behaviour of the app's own page (pages/) in a browser, with the app's commands stubbed.
//
//   cargo build                                   # copies the fonts into pages/
//   node pages-test/run.mjs [--shots DIR] [--ui-dir DIR]
//
// Playwright comes from crates/web/ui/node_modules (or DIR). --shots writes a picture of every screen.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const option = (name, fallback) => {
	const at = process.argv.indexOf(name);
	return at > 0 ? process.argv[at + 1] : fallback;
};
const uiDir = resolve(option("--ui-dir", join(here, "../../../crates/web/ui")));
const shots = option("--shots", null);
const { chromium } = createRequire(join(uiDir, "package.json"))("@playwright/test");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const files = createServer((request, response) => {
	const { pathname } = new URL(request.url, "http://localhost");
	if (pathname === "/daemon") return response.end("<!doctype html><title>daemon</title>");
	try {
		const body = readFileSync(join(here, "../pages", pathname));
		response.writeHead(200, { "content-type": TYPES[extname(pathname)] ?? "text/plain" }).end(body);
	} catch {
		response.writeHead(404).end();
	}
});
await new Promise((done) => files.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${files.address().port}`;

const BOX = { name: "homelab", url: "https://homelab.example/" };
const PI = { name: "<img src=x onerror=alert(1)>", url: "https://192.168.1.20:18789/" };
const LOCAL = { name: null, url: null };
const phone = (servers, current = servers[0] ?? null) => ({ platform: "ios", local: false, servers, current, inUse: false });
const desktop = (servers, current = LOCAL) => ({ platform: "macos", local: true, servers, current, inUse: false });

/** `opens`: what `open_server` does, one per call, the last one again after that: "ok", "wait" or an error. */
function stub({ view, opens }) {
	let state = view;
	window.calls = [];
	window.__TAURI__ = {
		core: {
			async invoke(command, args) {
				window.calls.push({ command, ...args });
				if (command === "servers_state") return state;
				if (command === "check_address") {
					const address = args.address.trim();
					if (!address) throw { code: "empty" };
					if (address.startsWith("http://")) throw { code: "insecure" };
					return new URL(address.includes("://") ? address : `https://${address}`).href;
				}
				if (command === "add_server") {
					if (args.url.includes("silent")) throw { code: "unreachable", message: "refused" };
					state = { ...state, servers: [...state.servers, { name: new URL(args.url).hostname.split(".")[0], url: args.url }] };
					return state;
				}
				if (command === "forget_server") {
					const wasCurrent = state.current?.url === args.url;
					const servers = state.servers.filter((server) => server.url !== args.url);
					const current = wasCurrent ? (state.local ? { name: null, url: null } : null) : state.current;
					state = { ...state, servers, current, inUse: state.inUse && !wasCurrent };
					return state;
				}
				if (command === "open_server") {
					const result = opens.length > 1 ? opens.shift() : opens[0];
					if (result === "wait") return new Promise(() => {});
					if (result !== "ok") throw result;
				}
			},
		},
	};
}

const browser = await chromium.launch();
const failures = [];
const DOWN = { code: "unreachable", message: "no `antre` binary found" };

async function check(name, { view, opens = ["wait"], path = "/index.html", daemon = "up", from = null, ...context }, run) {
	const session = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "fr-FR", ...context });
	const page = await session.newPage();
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("dialog", (dialog) => errors.push(`dialog ${dialog.message()}`));
	await page.clock.install();
	await page.addInitScript(stub, { view, opens });
	let reached = 0;
	const state = { daemon };
	await page.route("https://**/health", (route) => {
		reached += 1;
		if (state.daemon === "silent") return;
		return state.daemon === "up" ? route.fulfill({ body: "{}" }) : route.abort();
	});
	try {
		if (from) await page.goto(origin + from);
		await page.goto(origin + path);
		await page.evaluate(() => document.fonts.ready);
		await run(page, { calls: (command) => page.evaluate((wanted) => window.calls.filter((call) => call.command === wanted), command), state, reached: () => reached });
		assert.deepEqual(errors, []);
		console.log(`ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.error(`FAIL ${name}\n${error.stack}`);
	} finally {
		await session.close();
	}
}

const heading = (page, name) => page.getByRole("heading", { name, exact: true }).waitFor();
const button = (page, name) => page.getByRole("button", { name, exact: true });

await check("reaches the saved server, then says that it is slow", { view: phone([BOX, PI]), daemon: "silent" }, async (page, app) => {
	await page.getByRole("status").getByText("Connexion à homelab", { exact: true }).waitFor();
	assert.equal(await button(page, "Changer de serveur").isVisible(), false);
	await page.clock.runFor(4100);
	await page.getByRole("status").getByText("Le serveur met plus de temps que d’habitude.").waitFor();
	await button(page, "Changer de serveur").click();
	await heading(page, "Choisir un serveur");
	assert.equal((await app.calls("open_server")).length, 0);
});

await check("opens a server that answers", { view: phone([BOX]) }, async (page, app) => {
	await page.waitForFunction(() => window.calls.some((call) => call.command === "open_server"));
	assert.deepEqual(await app.calls("open_server"), [{ command: "open_server", url: BOX.url, chosen: false }]);
});

await check("tries again by itself while the server is down", { view: phone([BOX]), daemon: "down" }, async (page, app) => {
	await heading(page, "homelab ne répond pas");
	assert.equal(await page.evaluate(() => document.activeElement.id), "down-title");
	await page.clock.runFor(10_100);
	await page.waitForFunction(() => true);
	assert.equal(app.reached(), 2);
	await heading(page, "homelab ne répond pas");
	app.state.daemon = "up";
	await page.clock.runFor(10_100);
	await page.waitForFunction(() => window.calls.some((call) => call.command === "open_server"));
});

await check("stops trying once the user looks at the list", { view: phone([BOX]), daemon: "down" }, async (page, app) => {
	await heading(page, "homelab ne répond pas");
	await button(page, "Changer de serveur").click();
	await heading(page, "Choisir un serveur");
	await page.clock.runFor(30_000);
	assert.equal(app.reached(), 1);
});

await check("a server that is down can be forgotten, after a question", { view: phone([BOX]), daemon: "down" }, async (page, app) => {
	await button(page, "Oublier ce serveur").click();
	await heading(page, "Oublier homelab ?");
	assert.equal((await app.calls("forget_server")).length, 0);
	await button(page, "Oublier ce serveur").click();
	await heading(page, "Votre agent, chez vous.");
	assert.deepEqual(await app.calls("forget_server"), [{ command: "forget_server", url: BOX.url }]);
});

await check("lists the servers and opens the one picked", { view: { ...phone([BOX, PI]), inUse: true }, path: "/index.html?change" }, async (page, app) => {
	await heading(page, "Choisir un serveur");
	assert.equal(await page.getByRole("listitem").count(), 2);
	assert.equal(await page.locator('[aria-current="true"]').innerText(), "homelab\nhttps://homelab.example");
	assert.equal(await page.locator("img").count(), 0, "a name is text");
	await page.getByRole("listitem").nth(1).getByRole("button").click();
	await page.waitForFunction(() => window.calls.some((call) => call.command === "open_server"));
	assert.deepEqual(await app.calls("open_server"), [{ command: "open_server", url: PI.url, chosen: true }]);
});

await check("Back returns to the page the user left", { view: { ...phone([BOX]), inUse: true }, from: "/daemon", path: "/index.html?change" }, async (page) => {
	await button(page, "Retour").click();
	await page.waitForURL("**/daemon");
});

await check("Back opens the server without a page to return to", { view: { ...phone([BOX]), inUse: true }, path: "/index.html?change" }, async (page, app) => {
	await page.evaluate(() => {
		history.back = () => {};
	});
	await button(page, "Retour").click();
	await page.clock.runFor(800);
	await page.waitForFunction(() => window.calls.some((call) => call.command === "open_server"));
	assert.equal((await app.calls("open_server"))[0].url, BOX.url);
});

await check("the address that forgets only asks", { view: { ...phone([BOX, PI]), inUse: true }, path: "/index.html?change&forget" }, async (page, app) => {
	await heading(page, "Oublier homelab ?");
	await page.clock.runFor(30_000);
	assert.equal((await app.calls("forget_server")).length, 0);
	await button(page, "Oublier ce serveur").click();
	await heading(page, "Choisir un serveur");
	assert.equal(await page.getByRole("listitem").count(), 1);
	assert.equal(await button(page, "Retour").isVisible(), false);
});

await check("first launch: checks the address before saving it", { view: phone([]) }, async (page, app) => {
	await heading(page, "Votre agent, chez vous.");
	const field = page.getByRole("textbox", { name: "Adresse du serveur", exact: true });
	await field.press("Enter");
	await page.getByRole("alert").getByText("Donnez l’adresse de votre serveur.", { exact: true }).waitFor();
	await field.fill("http://box.example");
	assert.equal(await page.locator("#address-error").textContent(), "");
	await field.press("Enter");
	await page.getByRole("alert").getByText("Antre se connecte seulement en https").waitFor();
	app.state.daemon = "down";
	await field.fill("box.example");
	await field.press("Enter");
	await page.getByRole("alert").getByText("Cette adresse ne répond pas").waitFor();
	assert.equal((await app.calls("add_server")).length, 0);
	app.state.daemon = "up";
	await field.press("Enter");
	await page.waitForFunction(() => window.calls.some((call) => call.command === "open_server"));
	assert.deepEqual(await app.calls("open_server"), [{ command: "open_server", url: "https://box.example/", chosen: true }]);
});

await check("desktop: starts Antre here, and says why it could not", { view: desktop([]), opens: [DOWN, "wait"] }, async (page, app) => {
	await heading(page, "Antre n’a pas démarré");
	await page.getByText(DOWN.message, { exact: true }).waitFor();
	await page.clock.runFor(30_000);
	assert.equal((await app.calls("open_server")).length, 1, "a sidecar is not started in a loop");
	await button(page, "Réessayer maintenant").click();
	await page.getByRole("status").getByText("Démarrage d’Antre", { exact: true }).waitFor();
	assert.equal(app.reached(), 0);
});

await check("desktop: this computer is in the list, and leaving cancels", { view: desktop([BOX]) }, async (page, app) => {
	await page.clock.runFor(4100);
	await button(page, "Changer de serveur").click();
	assert.equal((await app.calls("cancel_open")).length, 1);
	assert.equal(await page.locator('[aria-current="true"]').innerText(), "Ce Mac\nAntre tourne ici, sans serveur à part");
	await button(page, "Ajouter un serveur").click();
	assert.equal(await page.evaluate(() => document.activeElement.id), "address");
	await page.keyboard.type("silent.example");
	await page.keyboard.press("Enter");
	await page.getByRole("alert").getByText("Cette adresse ne répond pas").waitFor();
	await button(page, "Retour").click();
	await heading(page, "Choisir un serveur");
});

for (const [locale, title] of [["en-US", "Choose a server"], ["zh-CN", "选择服务器"], ["zh-Hant-HK", "選擇伺服器"], ["de-DE", "Choose a server"]]) {
	await check(`speaks ${locale}`, { view: phone([BOX]), path: "/index.html?change", locale }, (page) => heading(page, title));
}

await check("every control is large enough for a finger", { view: { ...phone([BOX, PI]), inUse: true }, path: "/index.html?change", hasTouch: true, isMobile: true }, async (page) => {
	const small = () => page.evaluate(() => [...document.querySelectorAll("button, input")].filter((node) => node.offsetParent).filter((node) => {
		const before = getComputedStyle(node, "::before");
		const extra = before.position === "absolute" ? -2 * Number.parseFloat(before.top) : 0;
		return node.offsetHeight + extra < 44;
	}).map((node) => node.id || node.textContent));
	assert.deepEqual(await small(), []);
	await button(page, "Ajouter un serveur").click();
	assert.deepEqual(await small(), []);
});

if (shots) {
	mkdirSync(shots, { recursive: true });
	const list = "/index.html?change";
	const screens = {
		connecting: [phone([BOX]), { daemon: "silent" }],
		slow: [phone([BOX]), { daemon: "silent", after: 4100 }],
		down: [phone([BOX]), { daemon: "down" }],
		list: [{ ...phone([BOX, { ...PI, name: "192.168.1.20" }]), inUse: true }, { path: list }],
		first: [phone([]), {}],
		forget: [{ ...phone([BOX]), inUse: true }, { path: `${list}&forget` }],
		"local-down": [desktop([BOX]), { opens: [DOWN] }],
		"local-list": [{ ...desktop([BOX, { ...PI, name: "192.168.1.20" }], BOX), inUse: true }, { path: list }],
		add: [desktop([BOX]), { path: list, click: "Ajouter un serveur" }],
	};
	for (const [name, [view, { after, click, ...options }]] of Object.entries(screens)) {
		for (const width of [390, 1280]) {
			for (const colorScheme of ["light", "dark"]) {
				const viewport = { width, height: width === 390 ? 844 : 820 };
				await check(`picture ${name} ${width} ${colorScheme}`, { view, viewport, colorScheme, reducedMotion: "reduce", ...options }, async (page) => {
					if (after) await page.clock.runFor(after);
					if (click) await button(page, click).click();
					await page.waitForFunction(() => document.querySelector("section:not([hidden])"));
					if (name.includes("down")) await page.getByRole("heading").waitFor();
					const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
					assert.equal(wide, false, "scrolls sideways");
					await page.screenshot({ path: join(shots, `${name}-${width}-${colorScheme}.png`) });
				});
			}
		}
	}
}

await browser.close();
files.close();
if (failures.length) {
	console.error(`${failures.length} failed`);
	process.exit(1);
}
