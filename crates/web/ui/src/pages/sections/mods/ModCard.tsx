// ── One installed mod ────────────────────────────────────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { confirmAction } from "../../../confirm";
import { t } from "../../../i18n";
import type { ModInfo } from "../../../mods/types";
import { revokeMod, setEnabled, uninstallMod } from "./api";
import { ConsentReview } from "./ConsentReview";
import { ModSettingsForm } from "./ModSettingsForm";
import { skippedText } from "./mod-text";

interface ModCardProps {
	mod: ModInfo;
	/** Open the capability review right away (just installed). */
	reviewing?: boolean;
	onChanged: (error?: string) => void;
}

type Panel = "none" | "review" | "settings";

function statusBadge(mod: ModInfo): { text: string; className: string } {
	if (mod.pendingUpdate)
		return {
			text: t("mods:status.update", { version: mod.pendingUpdate.version }),
			className: "an-badge an-badge--lantern",
		};
	if (mod.consent.state === "pending")
		return { text: t("mods:status.needsApproval"), className: "an-badge an-badge--warn" };
	if (mod.enabled) return { text: t("mods:status.enabled"), className: "an-badge an-badge--ok" };
	return { text: t("mods:status.disabled"), className: "an-badge an-badge--outline" };
}

function contributionsSummary(mod: ModInfo): string {
	const parts: string[] = [];
	if (mod.tools.length) parts.push(t("mods:summary.tools", { count: mod.tools.length }));
	if (mod.ui.panels) parts.push(t("mods:summary.panels", { count: mod.ui.panels }));
	if (mod.ui.status) parts.push(t("mods:summary.status", { count: mod.ui.status }));
	if (mod.ui.commands) parts.push(t("mods:summary.commands", { count: mod.ui.commands }));
	if (mod.ui.settings) parts.push(t("mods:summary.settings", { count: mod.ui.settings }));
	return parts.join(" · ");
}

export function ModCard({ mod, reviewing, onChanged }: ModCardProps): VNode {
	const [panel, setPanel] = useState<Panel>(reviewing ? "review" : "none");
	const [busy, setBusy] = useState(false);
	const status = statusBadge(mod);
	const granted = mod.consent.state === "granted" && mod.grantedBy !== null;
	const needsReview = mod.consent.state === "pending" || mod.pendingUpdate !== null;
	const trust = mod.trust ?? (mod.source.kind === "registry" ? "registry" : "local");

	const run = async (work: () => Promise<{ error?: string }>) => {
		setBusy(true);
		const result = await work();
		setBusy(false);
		onChanged(result.error);
	};
	const uninstall = async () => {
		const yes = await confirmAction({
			title: t("mods:uninstallConfirm", { mod: mod.name }),
			confirmLabel: t("mods:uninstall"),
			tone: "danger",
		});
		if (yes) await run(() => uninstallMod(mod.id));
	};

	return (
		<li className="mod-card an-card an-card__pad flex flex-col gap-2" data-mod-id={mod.id}>
			<div className="flex items-start gap-3">
				<span className="an-i an-i-puzzle an-i--lg text-[var(--muted)] mt-0.5" aria-hidden="true" />
				<div className="flex flex-col gap-1 min-w-0 flex-1">
					<div className="flex items-center gap-2 flex-wrap">
						<span className="font-display text-ink-strong">{mod.name}</span>
						<span className={status.className}>{status.text}</span>
						<span className="an-badge an-badge--outline" data-trust={trust}>
							{t(`mods:trust.${trust}`)}
						</span>
						{mod.sdk ? <span className="text-xs text-[var(--muted)]">SDK {mod.sdk}</span> : null}
					</div>
					<span className="text-xs text-[var(--muted)] font-mono">
						{mod.id} {mod.version}
					</span>
					{mod.description ? <p className="text-sm m-0">{mod.description}</p> : null}
					{contributionsSummary(mod) ? (
						<span className="text-xs text-[var(--muted)]">{contributionsSummary(mod)}</span>
					) : null}
					{mod.signature ? (
						<span className="text-xs text-[var(--muted)]">
							{t("mods:signedBy", { scheme: mod.signature.scheme, identity: mod.signature.identity })}
						</span>
					) : null}
					{mod.dependencies.map((dependency) => (
						<span
							key={dependency.id}
							className={`text-xs ${dependency.problem ? "text-[var(--error)]" : "text-[var(--muted)]"}`}
						>
							{dependency.problem
								? t(`mods:dependency.${dependency.problem.problem}`, {
										id: dependency.id,
										requirement: dependency.requirement,
										installed: dependency.problem.installed ?? "",
									})
								: t("mods:dependency.ok", { id: dependency.id, requirement: dependency.requirement })}
						</span>
					))}
					{(mod.skippedParts?.map(skippedText) ?? mod.skipped).map((reason) => (
						<span key={reason} className="text-xs text-[var(--muted)]">
							{t("mods:skipped", { reason })}
						</span>
					))}
					{mod.error ? (
						<span role="alert" className="text-xs text-[var(--error)]">
							{mod.error}
						</span>
					) : null}
				</div>
				{granted && !mod.pendingUpdate ? (
					<label className="flex items-center gap-2 text-xs text-[var(--muted)] shrink-0">
						<input
							type="checkbox"
							className="an-switch"
							role="switch"
							aria-checked={mod.enabled}
							checked={mod.enabled}
							disabled={busy}
							aria-label={t("mods:enableLabel", { mod: mod.name })}
							onChange={() => void run(() => setEnabled(mod.id, !mod.enabled))}
						/>
					</label>
				) : null}
			</div>
			<div className="flex gap-2 flex-wrap">
				{needsReview ? (
					<button
						type="button"
						className="an-btn an-btn--sm an-btn--primary"
						disabled={busy}
						onClick={() => setPanel(panel === "review" ? "none" : "review")}
					>
						{t("mods:review")}
					</button>
				) : (
					<button
						type="button"
						className="an-btn an-btn--sm"
						disabled={busy}
						onClick={() => setPanel(panel === "review" ? "none" : "review")}
					>
						{t("mods:permissions")}
					</button>
				)}
				{mod.ui.settings > 0 && granted ? (
					<button
						type="button"
						className="an-btn an-btn--sm"
						disabled={busy}
						onClick={() => setPanel(panel === "settings" ? "none" : "settings")}
					>
						{t("mods:settings")}
					</button>
				) : null}
				{mod.grantedBy ? (
					<button
						type="button"
						className="an-btn an-btn--sm an-btn--ghost"
						disabled={busy}
						onClick={() => void run(() => revokeMod(mod.id))}
					>
						{t("mods:revoke")}
					</button>
				) : null}
				<button
					type="button"
					className="an-btn an-btn--sm an-btn--danger"
					disabled={busy}
					onClick={() => void uninstall()}
				>
					{t("mods:uninstall")}
				</button>
			</div>
			{panel === "review" ? (
				<ConsentReview
					mod={mod}
					onCancel={() => setPanel("none")}
					onDone={(error) => {
						if (!error) setPanel("none");
						onChanged(error);
					}}
				/>
			) : null}
			{panel === "settings" ? <ModSettingsForm modId={mod.id} modName={mod.name} /> : null}
		</li>
	);
}
