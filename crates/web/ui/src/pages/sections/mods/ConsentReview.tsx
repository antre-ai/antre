// ── Capability review ────────────────────────────────────────
//
// Host chrome only: a mod can ask for capabilities but never draws this
// screen. Every capability is listed with its risk; high and critical ones
// show their description and are marked. Each can be refused on its own
// (partial grant); the approval names the exact consent hash shown, so the
// gateway refuses it if the mod changed in between.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { t } from "../../../i18n";
import type { CapabilityView, ModInfo, Risk } from "../../../mods/types";
import { targetChecked } from "../../../typed-events";
import { grantMod } from "./api";
import { capabilityText } from "./mod-text";

const RISK_BADGE: Record<Risk, string> = {
	low: "an-badge an-badge--outline",
	medium: "an-badge an-badge--info",
	high: "an-badge an-badge--warn",
	critical: "an-badge an-badge--error",
};

interface ConsentReviewProps {
	mod: ModInfo;
	onDone: (error?: string) => void;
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

export function ConsentReview({ mod, onDone, onCancel }: ConsentReviewProps): VNode {
	const { hash, capabilities, fresh, update } = reviewSet(mod);
	const alreadyDenied = new Set(mod.denied.map((item) => item.capability));
	const [denied, setDenied] = useState<Set<string>>(alreadyDenied);
	const [busy, setBusy] = useState(false);

	const toggle = (capability: string, allowed: boolean) => {
		const next = new Set(denied);
		if (allowed) next.delete(capability);
		else next.add(capability);
		setDenied(next);
	};

	const approve = async () => {
		setBusy(true);
		const deny = capabilities.map((item) => item.capability).filter((capability) => denied.has(capability));
		const result = await grantMod(mod.id, hash, deny);
		setBusy(false);
		onDone(result.error);
	};

	return (
		<fieldset
			className="mod-consent an-card an-card__pad flex flex-col gap-3 m-0"
			aria-label={t("mods:consent.title", { mod: mod.name })}
		>
			<div className="flex flex-col gap-1">
				<span className="font-display text-ink-strong">{t("mods:consent.title", { mod: mod.name })}</span>
				<span className="text-xs text-[var(--muted)]">
					{update ? t("mods:consent.updateHint", { version: update }) : t("mods:consent.hint")}
				</span>
			</div>
			{capabilities.length === 0 ? (
				<p className="text-sm m-0">{t("mods:consent.nothing")}</p>
			) : (
				<ul className="flex flex-col gap-2 list-none p-0 m-0">
					{capabilities.map((item) => {
						const elevated = item.risk === "high" || item.risk === "critical";
						const allowed = !denied.has(item.capability);
						return (
							<li
								key={item.capability}
								className={`mod-capability flex items-start gap-2 ${elevated ? "mod-capability--elevated" : ""}`}
								data-capability={item.capability}
								data-risk={item.risk}
							>
								<input
									type="checkbox"
									className="an-check mt-0.5"
									checked={allowed}
									disabled={busy}
									aria-label={t("mods:consent.allow", { capability: item.capability })}
									onChange={(event) => toggle(item.capability, targetChecked(event))}
								/>
								<div className="flex flex-col gap-0.5 min-w-0">
									<div className="flex items-center gap-2 flex-wrap">
										<code className="text-xs">{item.capability}</code>
										<span className={RISK_BADGE[item.risk]}>{t(`mods:risk.${item.risk}`)}</span>
										{fresh.has(item.capability) && mod.grantedBy ? (
											<span className="an-badge an-badge--lantern">{t("mods:consent.new")}</span>
										) : null}
									</div>
									<span className={`text-xs ${elevated ? "text-[var(--text)]" : "text-[var(--muted)]"}`}>
										{capabilityText(item)}
									</span>
								</div>
							</li>
						);
					})}
				</ul>
			)}
			<div className="flex gap-2">
				<button
					type="button"
					className="an-btn an-btn--sm an-btn--primary"
					disabled={busy || !hash}
					onClick={() => void approve()}
				>
					{denied.size > 0 ? t("mods:consent.approvePartial") : t("mods:consent.approve")}
				</button>
				<button type="button" className="an-btn an-btn--sm an-btn--ghost" disabled={busy} onClick={onCancel}>
					{t("common:actions.cancel")}
				</button>
			</div>
		</fieldset>
	);
}
