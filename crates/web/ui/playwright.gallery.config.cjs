// Checks the component library on its gallery page, without a gateway:
// `npm run e2e:gallery`. Screenshots go to gallery-shots/ for review.
const { defineConfig } = require("@playwright/test");

const port = process.env.ANTRE_GALLERY_PORT || "4181";

module.exports = defineConfig({
	testDir: "./e2e/gallery",
	fullyParallel: true,
	workers: process.env.CI ? 2 : 6,
	retries: 0,
	timeout: 20_000,
	expect: { timeout: 3_000 },
	reporter: "list",
	use: {
		baseURL: `http://127.0.0.1:${port}`,
		locale: "en-US",
		trace: "retain-on-failure",
	},
	webServer: {
		command: "node gallery/server.mjs",
		url: `http://127.0.0.1:${port}/`,
		reuseExistingServer: !process.env.CI,
		env: { ANTRE_GALLERY_PORT: port },
	},
});
