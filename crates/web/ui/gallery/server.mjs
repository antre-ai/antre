// Serves the component gallery on localhost, built again on each load so a
// reload shows the last edit. Never part of the app: nothing under src/ imports
// it and Vite does not build it.
//
//   npm run gallery            http://127.0.0.1:4180
//   ?legacy=1                  with the stylesheets the app still loads

import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = fileURLToPath(new URL(".", import.meta.url));
const assets = fileURLToPath(new URL("../../src/assets/", import.meta.url));
const port = Number(process.env.ANTRE_GALLERY_PORT || 4180);

const TYPES = {
	".css": "text/css",
	".html": "text/html; charset=utf-8",
	".js": "text/javascript",
	".mjs": "text/javascript",
	".png": "image/png",
	".svg": "image/svg+xml",
	".woff2": "font/woff2",
};

const LIBRARY_SHEETS = ["style.css"];
const APP_SHEETS = ["css/base.css", "css/layout.css", "css/chat.css", "css/components.css", "css/mobile.css", "style.css"];

async function page(legacy) {
	const html = await readFile(join(here, "index.html"), "utf8");
	const links = (legacy ? APP_SHEETS : LIBRARY_SHEETS).map((sheet) => `<link rel="stylesheet" href="/assets/${sheet}">`);
	return html.replace("<!-- stylesheets -->", links.join("\n"));
}

async function bundle() {
	const result = await build({
		entryPoints: [join(here, "gallery.tsx")],
		bundle: true,
		format: "esm",
		jsx: "automatic",
		jsxImportSource: "preact",
		sourcemap: "inline",
		write: false,
	});
	return result.outputFiles[0].text;
}

async function sendAsset(response, path) {
	const file = normalize(join(assets, path));
	if (!(file.startsWith(assets) && (await stat(file).catch(() => null))?.isFile())) {
		response.writeHead(404).end("not found");
		return;
	}
	response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
	createReadStream(file).pipe(response);
}

const server = createServer(async (request, response) => {
	const url = new URL(request.url ?? "/", "http://localhost");
	const send = (type, body) => response.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(body);
	try {
		if (url.pathname === "/") send(TYPES[".html"], await page(url.searchParams.has("legacy")));
		else if (url.pathname === "/gallery.js") send(TYPES[".js"], await bundle());
		else if (url.pathname === "/gallery.css") send(TYPES[".css"], await readFile(join(here, "gallery.css")));
		else if (url.pathname.startsWith("/assets/")) await sendAsset(response, url.pathname.slice("/assets/".length));
		else response.writeHead(404).end("not found");
	} catch (error) {
		console.error(error);
		response.writeHead(500, { "content-type": "text/plain" }).end(String(error));
	}
});

server.listen(port, "127.0.0.1", () => console.log(`Component gallery: http://127.0.0.1:${port}`));
