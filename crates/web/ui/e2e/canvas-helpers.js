const { expectRpcOk } = require("./helpers");

const DESIGN_HTML =
	'<!doctype html><html><head><meta charset="utf-8"><title>Landing</title></head>' +
	'<body><h1 data-mid="hero">Hello canvas</h1><p data-mid="lede">Welcome to the preview</p></body></html>';

/** A design of the main chat, as the agent makes it: gives back the design and its first version. */
async function createDesign(page, title) {
	const params = { title, sessionKey: "main", html: DESIGN_HTML };
	return (await expectRpcOk(page, "canvas.create", params)).payload;
}

/** The pane that shows a design beside the chat. */
function designPane(page) {
	return page.getByRole("complementary", { name: "Design preview", exact: true });
}

module.exports = { createDesign, DESIGN_HTML, designPane };
