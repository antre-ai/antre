const { expectRpcOk } = require("./helpers");

const DESIGN_HTML =
	'<!doctype html><html><head><meta charset="utf-8"><title>Landing</title></head>' +
	'<body><h1 data-mid="hero">Hello canvas</h1><p data-mid="lede">Welcome to the preview</p></body></html>';

/** A design of the main chat, as the agent makes it: gives back the design and its first version. */
async function createDesign(page, title) {
	const params = { title, sessionKey: "main", html: DESIGN_HTML };
	return (await expectRpcOk(page, "canvas.create", params)).payload;
}

/** The pane that shows a design, in the side dock. */
function designPane(page) {
	return page.getByRole("region", { name: "Design preview", exact: true });
}

/** "Preview" or "Artifacts", with the number of artifacts after it. */
function paneView(page, name) {
	return designPane(page).getByRole("radio", { name: new RegExp(`^${name}`) });
}

async function closeDesignPane(page) {
	await page.getByRole("button", { name: "Close Canvas", exact: true }).click();
	await page.getByRole("button", { name: "Hide the panes", exact: true }).click();
}

module.exports = { createDesign, DESIGN_HTML, designPane, closeDesignPane, paneView };
