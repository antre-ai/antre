// ── Capability review ────────────────────────────────────────
//
// Host chrome only: a mod can ask for capabilities but never draws this
// screen. Every capability is listed with its risk; high and critical ones
// show their description and are marked. Each can be refused on its own
// (partial grant); the approval names the exact consent hash shown, so the
// gateway refuses it if the mod changed in between.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge, type BadgeProps } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Actions } from "../../../components/ui/Card";
import { Checkbox } from "../../../components/ui/Checkbox";
import { Fieldset } from "../../../components/ui/Field";
import { FormMessage } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import type { CapabilityView, ModInfo, Risk } from "../../../mods/types";
import { useFailure } from "../../../outcomes";
import { grantMod } from "./api";
import { capabilityText } from "./mod-text";

const RISK_LOOK: Record<Risk, Pick<BadgeProps, "tone" | "outline">> = {
	low: { outline: true },
	medium: { tone: "info" },
	high: { tone: "warn" },
	critical: { tone: "error" },
};

interface ConsentReviewProps {
	mod: ModInfo;
	onApproved: () => void;
	onCancel: () => void;
}

function reviewSet(mod: ModInfo): {
	hash: string;
	capabilities: CapabilityView[];
	fresh: Set<string>;
	update: string | null;
} {
	if (mod.pendingUpdate) {
		return {
			hash: mod.pendingUpdate.consentHash,
			capabilities: mod.pendingUpdate.capabilities,
			fresh: new Set(mod.pendingUpdate.missing.map((item) => item.capability)),
			update: mod.pendingUpdate.version,
		};
	}
	const missing = mod.consent.state === "pending" ? mod.consent.missing : [];
	return {
		hash: mod.consent.state === "pending" ? mod.consent.consent_hash : "",
		capabilities: mod.capabilities,
		fresh: new Set(missing),
		update: null,
	};
}

export function ConsentReview({ mod, onApproved, onCancel }: ConsentReviewProps): VNode {
	const { hash, capabilities, fresh, update } = reviewSet(mod);
	const alreadyDenied = new Set(mod.denied.map((item) => item.capability));
	const [denied, setDenied] = useState<Set<string>>(alreadyDenied);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useFailure();

	const toggle = (capability: string, allowed: boolean) => {
		const next = new Set(denied);
		if (allowed) next.delete(capability);
		else next.add(capability);
		setDenied(next);
	};

	const approve = async () => {
		setBusy(true);
		setError(null);
		const deny = capabilities.map((item) => item.capability).filter((capability) => denied.has(capability));
		const result = await grantMod(mod.id, hash, deny);
		setBusy(false);
		if (result.error) setError(result.error);
		else onApproved();
	};

	return (
		<Fieldset
			legend={t("mods:consent.title", { mod: mod.name })}
			hint={update ? t("mods:consent.updateHint", { version: update }) : t("mods:consent.hint")}
		>
			{capabilities.length === 0 ? (
				<p className="text-body">{t("mods:consent.nothing")}</p>
			) : (
				<ul className="flex flex-col gap-3 max-md:gap-0 pointer-coarse:gap-0">
					{capabilities.map((item) => {
						const { capability, risk } = item;
						const elevated = risk === "high" || risk === "critical";
						return (
							<li key={capability} data-capability={capability} data-risk={risk}>
								<Checkbox
									checked={!denied.has(capability)}
									disabled={busy}
									// A name of its own: the label also holds the badges.
									aria-labelledby={undefined}
									aria-label={t("mods:consent.allow", { capability })}
									label={
										<span className="flex flex-wrap items-center gap-2">
											<code className="font-code text-code">{capability}</code>
											<Badge {...RISK_LOOK[risk]}>{t(`mods:risk.${risk}`)}</Badge>
											{fresh.has(capability) && mod.grantedBy ? (
												<Badge tone="warn">{t("mods:consent.new")}</Badge>
											) : null}
										</span>
									}
									hint={elevated ? <span className="text-ink">{capabilityText(item)}</span> : capabilityText(item)}
									onChange={(allowed) => toggle(capability, allowed)}
								/>
							</li>
						);
					})}
				</ul>
			)}
			<FormMessage error={error} />
			<Actions>
				<Button disabled={busy} onClick={onCancel}>
					{t("common:actions.cancel")}
				</Button>
				<Button variant="primary" busy={busy} disabled={!hash} onClick={() => void approve()}>
					{denied.size > 0 ? t("mods:consent.approvePartial") : t("mods:consent.approve")}
				</Button>
			</Actions>
		</Fieldset>
	);
}
