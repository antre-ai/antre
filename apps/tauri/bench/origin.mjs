// The design origin for the canvas bench: a real origin of its own, like the
// canvas render port (`separate_origin`), on http://127.0.0.1:48790.
//
//   node bench/origin.mjs [--serve-dist PORT] [--out FILE]
//
// PUT /d/bench/<name>.html stores a design, GET serves it. With --serve-dist
// the bench pages are also served on PORT, a different origin of the same
// host (as the app port and render port are), and POST /report writes the
// result a browser without Tauri IPC sends (?report=<url>) to FILE.
import { createReadStream, existsSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const DESIGN_PORT = 48790;
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "../dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const CORS = {
	"access-control-allow-origin": "*",
	"access-control-allow-methods": "GET, PUT, POST",
	"access-control-allow-headers": "content-type",
};

function body(request) {
	return new Promise((resolveBody) => {
		const chunks = [];
		request.on("data", (chunk) => chunks.push(chunk));
		request.on("end", () => resolveBody(Buffer.concat(chunks)));
	});
}

/** Start the design origin. `onReport` receives POST /report bodies. */
export function startDesignOrigin(onReport = () => {}) {
	const designs = new Map();
	const server = createServer(async (request, response) => {
		const path = new URL(request.url, "http://x").pathname;
		if (request.method === "OPTIONS") return response.writeHead(204, CORS).end();
		if (request.method === "PUT" && path.startsWith("/d/bench/")) {
			designs.set(path, await body(request));
			return response.writeHead(204, CORS).end();
		}
		if (request.method === "POST" && path === "/report") {
			onReport(JSON.parse((await body(request)).toString()));
			return response.writeHead(204, CORS).end();
		}
		const design = designs.get(path);
		if (request.method === "GET" && design) {
			return response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" }).end(design);
		}
		response.writeHead(404, CORS).end();
	});
	return new Promise((resolveServer) => server.listen(DESIGN_PORT, "127.0.0.1", () => resolveServer(server)));
}

function serveDist(port) {
	const server = createServer((request, response) => {
		const path = join(dist, decodeURIComponent(new URL(request.url, "http://x").pathname));
		if (!path.startsWith(dist) || !existsSync(path) || statSync(path).isDirectory()) {
			return response.writeHead(404).end();
		}
		response.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" });
		createReadStream(path).pipe(response);
	});
	server.listen(port, "127.0.0.1");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const arg = (name) => {
		const index = process.argv.indexOf(name);
		return index > 0 ? process.argv[index + 1] : undefined;
	};
	const out = arg("--out");
	await startDesignOrigin((result) => {
		console.error(JSON.stringify(result.variants ?? result));
		if (out) writeFileSync(out, JSON.stringify(result, null, 2));
	});
	const distPort = arg("--serve-dist");
	if (distPort) serveDist(Number(distPort));
	console.error(`design origin on http://127.0.0.1:${DESIGN_PORT}${distPort ? `, pages on http://127.0.0.1:${distPort}` : ""}`);
}
