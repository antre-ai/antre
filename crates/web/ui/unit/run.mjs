// Bundles each unit test with esbuild (the sources import without file
// extensions, which Node cannot resolve) and runs them with `node --test`.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = fileURLToPath(new URL(".", import.meta.url));
const tests = readdirSync(here).filter((name) => name.endsWith(".test.ts"));
const outdir = mkdtempSync(join(tmpdir(), "antre-unit-"));
try {
	await build({
		entryPoints: tests.map((name) => join(here, name)),
		bundle: true,
		platform: "node",
		format: "esm",
		outdir,
		outExtension: { ".js": ".mjs" },
		logLevel: "warning",
	});
	const files = readdirSync(outdir).map((name) => join(outdir, name));
	const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
	process.exitCode = result.status ?? 1;
} finally {
	rmSync(outdir, { recursive: true, force: true });
}
