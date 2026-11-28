// ── MCP server approval policy ──────────────────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { sendRpc } from "../../helpers";

/** Mirrors `McpTrustTier` in `crates/config/src/schema/runtime.rs`. */
export type McpTrustTier = "read-only" | "remember" | "ask" | "trusted" | "untrusted";

interface PolicyOption {
	tier: McpTrustTier;
	label: string;
	description: string;
}

export const DEFAULT_TRUST_TIER: McpTrustTier = "read-only";

export const POLICY_OPTIONS: PolicyOption[] = [
	{
		tier: "read-only",
		label: "Allow read-only tools",
		description: "Tools the server marks read-only run; others ask, and “always allow” is remembered.",
	},
	{
		tier: "remember",
		label: "Ask, then remember",
		description: "Every tool asks until you choose “always allow” for it.",
	},
	{
		tier: "ask",
		label: "Ask every time",
		description: "Every call asks. Nothing is remembered.",
	},
	{
		tier: "trusted",
		label: "Allow everything",
		description: "Tools run without asking.",
	},
	{
		tier: "untrusted",
		label: "Untrusted",
		description: "Every call asks, results are flagged, no sampling or questions.",
	},
];

export function policyLabel(tier: string | undefined): string {
	const option = POLICY_OPTIONS.find((candidate) => candidate.tier === (tier || DEFAULT_TRUST_TIER));
	return option ? option.label : tier || "";
}

/** Whether "always allow" answers are kept for this tier. */
export function remembersApprovals(tier: string | undefined): boolean {
	const effective = tier || DEFAULT_TRUST_TIER;
	return effective === "read-only" || effective === "remember";
}

interface ApprovalPolicyProps {
	serverName: string;
	trust?: string;
	alwaysAllow: string[];
	onSaved: (message: string, ok: boolean) => void;
}

export function ApprovalPolicy({ serverName, trust, alwaysAllow, onSaved }: ApprovalPolicyProps): VNode {
	const saving = useSignal(false);
	const current = trust || DEFAULT_TRUST_TIER;

	async function update(payload: Record<string, unknown>, success: string): Promise<void> {
		saving.value = true;
		try {
			const res = await sendRpc("mcp.update", { name: serverName, ...payload });
			onSaved(res?.ok ? success : `Failed: ${res?.error?.message || "unknown"}`, Boolean(res?.ok));
		} finally {
			saving.value = false;
		}
	}

	return (
		<div className="py-2">
			<fieldset className="border-0 p-0 m-0" disabled={saving.value}>
				<legend className="text-xs text-[var(--muted)] mb-1">Tool approval</legend>
				<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
					{POLICY_OPTIONS.map((option) => {
						const selected = option.tier === current;
						return (
							<label
								key={option.tier}
								className={`backend-card ${selected ? "selected" : ""} ${saving.value ? "disabled" : ""}`}
							>
								<span className="flex items-center gap-2">
									<input
										type="radio"
										name={`mcp-policy-${serverName}`}
										value={option.tier}
										checked={selected}
										onChange={() => void update({ trust: option.tier }, `"${serverName}": ${option.label}`)}
									/>
									<span className="text-sm font-medium text-[var(--text-strong)]">{option.label}</span>
								</span>
								<span className="text-xs text-[var(--muted)]">{option.description}</span>
							</label>
						);
					})}
				</div>
			</fieldset>
			{remembersApprovals(current) && (
				<div className="mt-2">
					<div className="text-xs text-[var(--muted)] mb-1">Always allowed tools</div>
					{alwaysAllow.length === 0 ? (
						<div className="text-xs text-[var(--muted)]">
							None yet. Choose &ldquo;Always allow&rdquo; when a tool asks for approval.
						</div>
					) : (
						<ul className="flex flex-wrap gap-1.5" aria-label="Always allowed tools">
							{alwaysAllow.map((tool) => (
								<li
									key={tool}
									className="flex items-center gap-1 rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs font-mono"
								>
									{tool}
									<button
										type="button"
										className="text-[var(--muted)] hover:text-[var(--text-strong)]"
										aria-label={`Forget ${tool}`}
										disabled={saving.value}
										onClick={() =>
											void update(
												{ always_allow: alwaysAllow.filter((name) => name !== tool) },
												`"${tool}" will ask again`,
											)
										}
									>
										{"×"}
									</button>
								</li>
							))}
						</ul>
					)}
				</div>
			)}
		</div>
	);
}
