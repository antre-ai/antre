#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
locales_dir="$repo_root/crates/web/ui/src/locales"

if [[ ! -d "$locales_dir/en" ]]; then
	echo "Missing English locale directory: $locales_dir/en" >&2
	exit 1
fi

node --input-type=module - "$locales_dir" "$repo_root" <<'NODE'
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [localesDir, repoRoot] = process.argv.slice(2);
const { staleExceptions, translationProblems, wordingProblems } = await import(
	pathToFileURL(path.join(repoRoot, "scripts/i18n-wording.mjs")).href
);

function flattenKeys(value, prefix = "", out = new Set()) {
	if (value == null || typeof value !== "object" || Array.isArray(value)) {
		if (prefix) out.add(prefix);
		return out;
	}
	for (const [key, child] of Object.entries(value)) {
		const next = prefix ? `${prefix}.${key}` : key;
		if (child != null && typeof child === "object" && !Array.isArray(child)) {
			flattenKeys(child, next, out);
		} else {
			out.add(next);
		}
	}
	return out;
}

function flattenTexts(value, prefix = "") {
	if (typeof value === "string") return [[prefix, value]];
	if (value == null || typeof value !== "object") return [];
	return Object.entries(value).flatMap(([key, child]) => flattenTexts(child, prefix ? `${prefix}.${key}` : key));
}

// Node <22 cannot import .ts files directly.  The locale modules are
// plain-JS default exports so we can safely copy them to a temp .mjs
// file for import when the original extension is unsupported.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-"));

function copyLocaleModules(sourceDir, targetDir) {
	fs.mkdirSync(targetDir, { recursive: true });
	for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
		const source = path.join(sourceDir, entry.name);
		if (entry.isDirectory()) {
			copyLocaleModules(source, path.join(targetDir, entry.name));
			continue;
		}
		if (!entry.name.endsWith(".ts")) continue;
		const target = path.join(targetDir, entry.name.replace(/\.ts$/, ".mjs"));
		const contents = fs.readFileSync(source, "utf8").replace(
			/(from\s+["'])(\.\.?\/[^"']+)(["'])/g,
			(_match, prefix, specifier, suffix) => {
				const rewritten = specifier.endsWith(".ts")
					? specifier.replace(/\.ts$/, ".mjs")
					: `${specifier}.mjs`;
				return `${prefix}${rewritten}${suffix}`;
			},
		);
		fs.writeFileSync(target, contents);
	}
}

copyLocaleModules(localesDir, tmpDir);

async function loadLocaleModule(filePath) {
	let target = filePath;
	if (filePath.endsWith(".ts")) {
		target = path.join(tmpDir, path.relative(localesDir, filePath)).replace(/\.ts$/, ".mjs");
	}
	const fileUrl = `${pathToFileURL(target).href}?v=${Date.now()}`;
	const mod = await import(fileUrl);
	return mod.default ?? {};
}

function sortedLocaleDirs(baseDir) {
	return fs
		.readdirSync(baseDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();
}

function sortedNamespaceFiles(enDir) {
	return fs
		.readdirSync(enDir, { withFileTypes: true })
		.filter((entry) => entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".js")))
		.map((entry) => entry.name)
		.sort();
}

const localeDirs = sortedLocaleDirs(localesDir);
if (!localeDirs.includes("en")) {
	console.error("Missing required locale directory: en");
	process.exit(1);
}

const namespaceFiles = sortedNamespaceFiles(path.join(localesDir, "en"));
if (namespaceFiles.length === 0) {
	console.error("No locale namespace files found under en/");
	process.exit(1);
}

let hasFailures = false;
const problemCounts = new Map();
const textKeys = [];

function reportWording(where, problems) {
	for (const { id, say, found } of problems) {
		hasFailures = true;
		problemCounts.set(id, (problemCounts.get(id) ?? 0) + 1);
		console.error(`[${where}] ${id}: ${say}: ${found}`);
	}
}

/** The pages that the server writes itself: their texts are in Rust, by language. */
function checkServerTexts(locale) {
	const name = `${locale.toLowerCase().replace("-", "_")}.rs`;
	const file = path.join(repoRoot, "crates/common/src/outside_page/texts", name);
	for (const [index, line] of fs.readFileSync(file, "utf8").split("\n").entries()) {
		for (const [, text] of line.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
			const where = `${path.relative(repoRoot, file)}:${index + 1}`;
			reportWording(where, wordingProblems(locale, where, text.replaceAll("\\u{a0}", "\u00a0")));
		}
	}
}

for (const namespaceFile of namespaceFiles) {
	const enPath = path.join(localesDir, "en", namespaceFile);
	const enObj = await loadLocaleModule(enPath);
	const enKeys = flattenKeys(enObj);
	const namespace = namespaceFile.replace(/\.\w+$/, "");
	const english = new Map(flattenTexts(enObj).map(([key, text]) => [`${namespace}:${key}`, text]));
	for (const [key, text] of english) {
		textKeys.push(key);
		reportWording(`en ${key}`, wordingProblems("en", key, text));
	}

	for (const locale of localeDirs) {
		if (locale === "en") continue;

		const localePath = path.join(localesDir, locale, namespaceFile);
		if (!fs.existsSync(localePath)) {
			hasFailures = true;
			console.error(`[${locale}] missing namespace file: ${namespaceFile}`);
			continue;
		}

		const localeObj = await loadLocaleModule(localePath);
		const localeKeys = flattenKeys(localeObj);

		for (const [name, text] of flattenTexts(localeObj)) {
			const key = `${namespace}:${name}`;
			reportWording(`${locale} ${key}`, [
				...wordingProblems(locale, key, text),
				...(english.has(key) ? translationProblems(key, english.get(key), text) : []),
			]);
		}

		const missing = [...enKeys].filter((k) => !localeKeys.has(k)).sort();
		const extra = [...localeKeys].filter((k) => !enKeys.has(k)).sort();

		if (missing.length === 0 && extra.length === 0) {
			continue;
		}

		hasFailures = true;
		console.error(`[${locale}/${namespaceFile}] missing=${missing.length}, extra=${extra.length}`);
		for (const key of missing.slice(0, 20)) {
			console.error(`  - missing: ${key}`);
		}
		if (missing.length > 20) {
			console.error(`  - ... ${missing.length - 20} more missing keys`);
		}
		for (const key of extra.slice(0, 20)) {
			console.error(`  + extra: ${key}`);
		}
		if (extra.length > 20) {
			console.error(`  + ... ${extra.length - 20} more extra keys`);
		}
	}
}

fs.rmSync(tmpDir, { recursive: true, force: true });

for (const locale of localeDirs) checkServerTexts(locale);
for (const pattern of staleExceptions(textKeys)) {
	hasFailures = true;
	console.error(`scripts/i18n-wording.mjs has an exception for ${pattern}, which is gone`);
}

if (problemCounts.size > 0) {
	const counts = [...problemCounts].sort(([, one], [, other]) => other - one).map(([id, count]) => `${id} ${count}`);
	console.error(`Wording rules ("Words" in docs/src/design-system.md): ${counts.join(", ")}`);
}
if (hasFailures) {
	process.exit(1);
}

console.log(`i18n OK: ${localeDirs.length} locales, ${namespaceFiles.length} namespaces.`);
NODE
