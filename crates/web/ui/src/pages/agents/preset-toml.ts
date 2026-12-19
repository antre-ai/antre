// The TOML of an agent's file: what the form writes itself, and what it keeps.

import type { PresetFields } from "./agent-types";

export const PRESET_TOML_PLACEHOLDER = `model = "haiku"
timeout_secs = 30

[tools]
allow = ["read_file", "grep", "glob"]
deny = ["exec"]

# MCP server access: allow_servers OR deny_servers (not both)
# [mcp]
# allow_servers = ["github", "memory"]
# deny_servers = ["home-assistant"]

# Sandbox mode override
# [sandbox]
# mode = "all"        # "off" | "all" | "non-main"

# Skill access control
# [skills]
# deny = ["gaming", "social-media"]`;

/** What an id may hold: it names a folder. */
export function toAgentId(text: string): string {
	return text.toLowerCase().replace(/[^a-z0-9-]/g, "");
}

/** Parse a comma-separated string into a trimmed, non-empty array. */
export function parseCsvList(value: string): string[] {
	return value
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean);
}

/**
 * Remove named TOML sections (e.g. [mcp], [sandbox], [skills]) and their
 * key-value lines from a TOML string.  A section runs from its `[name]`
 * header to the next `[…]` header or end-of-string.
 */
export function stripTomlSections(toml: string, sectionNames: string[]): string {
	const lines = toml.split("\n");
	const result: string[] = [];
	let skipping = false;
	const headers = new Set(sectionNames.map((name) => `[${name}]`));
	for (const line of lines) {
		const trimmed = line.trim();
		if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
			skipping = headers.has(trimmed);
		}
		if (!skipping) {
			result.push(line);
		}
	}
	return result.join("\n");
}

/** Escape a string for TOML double-quoted values. */
function tomlEscape(text: string): string {
	return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r");
}

/** Build a TOML array literal from strings. */
function tomlArray(values: string[]): string {
	return `[${values.map((value) => `"${tomlEscape(value)}"`).join(", ")}]`;
}

/** The `model` set at the top of a preset's TOML; empty when it inherits. */
export function tomlModel(toml: string): string {
	const topLevel = toml.split(/^\s*\[/m)[0];
	return /^\s*model\s*=\s*["']([^"']+)["']/m.exec(topLevel)?.[1] ?? "";
}

/** Build TOML from structured capability fields. */
export function buildCapabilitiesToml(fields: PresetFields): string {
	const lines: string[] = [];
	if (fields.model) lines.push(`model = "${tomlEscape(fields.model)}"`);
	// MCP — always emit allow_servers when mode is "allow" (even if empty,
	// since allow_servers = [] means "deny all MCP tools").
	if (fields.mcp && fields.mcp.mode !== "all") {
		lines.push("");
		lines.push("[mcp]");
		const key = fields.mcp.mode === "allow" ? "allow_servers" : "deny_servers";
		lines.push(`${key} = ${tomlArray(fields.mcp.servers || [])}`);
	}
	// Sandbox — only mode is enforced at runtime via SandboxRouter override.
	if (fields.sandbox?.mode) {
		lines.push("");
		lines.push("[sandbox]");
		lines.push(`mode = "${tomlEscape(fields.sandbox.mode)}"`);
	}
	// Skills — emit allow/deny when present (including empty allow = [] which
	// means "deny all skills", matching the MCP allow_servers = [] semantics).
	const { skills } = fields;
	if (skills && (skills.allow != null || (skills.deny && skills.deny.length > 0))) {
		lines.push("");
		lines.push("[skills]");
		if (skills.allow != null) lines.push(`allow = ${tomlArray(skills.allow)}`);
		if (skills.deny && skills.deny.length > 0) lines.push(`deny = ${tomlArray(skills.deny)}`);
	}
	return lines.join("\n");
}
