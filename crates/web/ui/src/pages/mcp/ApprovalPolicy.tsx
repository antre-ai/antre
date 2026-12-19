// What the tools of an MCP server may do without asking.

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { RadioGroup } from "../../components/ui/Checkbox";
import { Chip } from "../../components/ui/Chip";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { failureReason } from "./servers";

/** Mirrors `McpTrustTier` in `crates/config/src/schema/runtime.rs`. */
export type McpTrustTier = "read-only" | "remember" | "ask" | "trusted" | "untrusted";

interface PolicyOption {
	tier: McpTrustTier;
	label: string;
	description: string;
}

export const DEFAULT_TRUST_TIER: McpTrustTier = "read-only";

export function policyOptions(): PolicyOption[] {
	return [
		{
			tier: "read-only",
			label: t("mcp:policy.readOnly"),
			description: t("mcp:policy.readOnlyHint"),
		},
		{
			tier: "remember",
			label: t("mcp:policy.remember"),
			description: t("mcp:policy.rememberHint"),
		},
		{
			tier: "ask",
			label: t("mcp:policy.ask"),
			description: t("mcp:policy.askHint"),
		},
		{
			tier: "trusted",
			label: t("mcp:policy.trusted"),
			description: t("mcp:policy.trustedHint"),
		},
		{
			tier: "untrusted",
			label: t("mcp:policy.untrusted"),
			description: t("mcp:policy.untrustedHint"),
		},
	];
}

export function policyLabel(tier: string | undefined): string {
	const option = policyOptions().find((candidate) => candidate.tier === (tier || DEFAULT_TRUST_TIER));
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
	const current = (trust || DEFAULT_TRUST_TIER) as McpTrustTier;

	async function update(payload: Record<string, unknown>, success: string): Promise<void> {
		saving.value = true;
		try {
			const res = await sendRpc("mcp.update", { name: serverName, ...payload });
			onSaved(
				res.ok ? success : t("mcp:policy.notSaved", { name: serverName, error: failureReason(res.error) }),
				res.ok,
			);
		} finally {
			saving.value = false;
		}
	}

	function forget(tool: string): void {
		if (saving.value) return;
		void update({ always_allow: alwaysAllow.filter((name) => name !== tool) }, t("mcp:willAskAgain", { tool }));
	}

	return (
		<>
			<RadioGroup
				label={t("mcp:policy.title")}
				value={current}
				busy={saving.value}
				options={policyOptions().map((option) => ({
					value: option.tier,
					label: option.label,
					hint: option.description,
				}))}
				onChange={(tier) => {
					const label = policyLabel(tier);
					void update({ trust: tier }, t("mcp:policy.saved", { name: serverName, policy: label }));
				}}
			/>
			{remembersApprovals(current) ? (
				<div className="flex flex-col gap-2">
					<div className="an-type-label">{t("mcp:policy.alwaysAllowed")}</div>
					{alwaysAllow.length === 0 ? (
						<div className="an-type-caption text-ink-muted">{t("mcp:policy.alwaysAllowedEmpty")}</div>
					) : (
						<ul className="flex flex-wrap gap-2" aria-label={t("mcp:policy.alwaysAllowed")}>
							{alwaysAllow.map((tool) => (
								<li key={tool}>
									<Chip look="mono" removeLabel={t("mcp:forgetTool", { tool })} onRemove={() => forget(tool)}>
										{tool}
									</Chip>
								</li>
							))}
						</ul>
					)}
				</div>
			) : null}
		</>
	);
}
