// ── One installed mod ────────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { isFocusLost, useFocusInRow } from "../../../components/keep-focus";
import { RowFailure } from "../../../components/RowFailure";
import { RowMenu } from "../../../components/RowMenu";
import { Badge, type Tone } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Switch } from "../../../components/ui/Checkbox";
import { useUniqueId } from "../../../components/ui/hooks";
import { ListRow } from "../../../components/ui/List";
import { contextMenuTrigger, type MenuSpec } from "../../../components/ui/Menu";
import { confirmAction } from "../../../confirm";
import { t } from "../../../i18n";
import type { ModInfo } from "../../../mods/types";
import { useFailure } from "../../../outcomes";
import { revokeMod, setEnabled, uninstallMod } from "./api";
import { ConsentReview } from "./ConsentReview";
import { ModSettingsForm } from "./ModSettingsForm";
import { errorText, skippedText } from "./mod-text";

interface ModCardProps {
	mod: ModInfo;
	/** It was just installed: opens the review of its permissions. */
	reviewing: boolean;
	onReviewed: () => void;
	onChanged: () => void;
}

type Panel = "none" | "review" | "settings";

function statusOf(mod: ModInfo): { text: string; tone: Tone } {
	if (mod.pendingUpdate) return { text: t("mods:status.update", { version: mod.pendingUpdate.version }), tone: "info" };
	if (mod.consent.state === "pending") return { text: t("mods:status.needsApproval"), tone: "warn" };
	if (mod.enabled) return { text: t("mods:status.enabled"), tone: "ok" };
	return { text: t("mods:status.disabled"), tone: "neutral" };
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

function ModFacts({ mod }: { mod: ModInfo }): VNode {
	const summary = contributionsSummary(mod);
	return (
		<>
			<div className="font-code">
				{mod.id} {mod.version}
				{mod.sdk ? ` · SDK ${mod.sdk}` : ""}
			</div>
			{mod.description ? <p className="text-small text-ink">{mod.description}</p> : null}
			{summary ? <div>{summary}</div> : null}
			{mod.signature ? (
				<div>{t("mods:signedBy", { scheme: mod.signature.scheme, identity: mod.signature.identity })}</div>
			) : null}
			{mod.dependencies
				.filter((dependency) => !dependency.problem)
				.map(({ id, requirement }) => (
					<div key={id}>{t("mods:dependency.ok", { id, requirement })}</div>
				))}
			{(mod.skippedParts?.map(skippedText) ?? mod.skipped).map((reason) => (
				<div key={reason}>{t("mods:skipped", { reason })}</div>
			))}
		</>
	);
}

function problemsOf(mod: ModInfo, failure?: string): VNode | null {
	const problems = mod.dependencies.filter((dependency) => dependency.problem);
	const error = errorText(mod);
	if (!(problems.length || error || failure)) return null;
	return (
		<>
			{problems.map(({ id, requirement, problem }) => (
				<div key={id}>
					{t(`mods:dependency.${problem?.problem}`, {
						id,
						requirement,
						installed: problem?.installed ?? "",
					})}
				</div>
			))}
			{error ? <div role="alert">{error}</div> : null}
			{failure && failure !== mod.error ? <RowFailure lines={[failure]} /> : null}
		</>
	);
}

/** The choices start anew when what is asked for changes. */
function reviewKey({ contentHash, consent, pendingUpdate }: ModInfo): string {
	return [contentHash, consent.state, pendingUpdate?.consentHash].join(":");
}

export function ModCard({ mod, reviewing, onReviewed, onChanged }: ModCardProps): VNode {
	const [panel, setPanel] = useState<Panel>("none");
	const [busy, setBusy] = useState(false);
	const [failure, setFailure] = useFailure();
	const actions = useFocusInRow();
	const reviewButton = useUniqueId();
	useEffect(() => {
		if (!reviewing) return;
		setPanel("review");
		// The row can be far under the form that installed the mod.
		const button = document.getElementById(reviewButton);
		button?.scrollIntoView({ block: "center" });
		const focused = document.activeElement;
		const isInEmptyField = focused instanceof HTMLInputElement && focused.value === "";
		if (isFocusLost() || isInEmptyField) button?.focus({ preventScroll: true });
	}, [reviewing]);
	const status = statusOf(mod);
	const granted = mod.consent.state === "granted" && mod.grantedBy !== null;
	const needsReview = mod.consent.state === "pending" || mod.pendingUpdate !== null;
	const trust = mod.trust ?? (mod.source.kind === "registry" ? "registry" : "local");

	const run = async (work: () => Promise<{ error?: string }>) => {
		setBusy(true);
		setFailure(null);
		const result = await work();
		setBusy(false);
		setFailure(result.error ?? null);
		onChanged();
	};
	const revoke = async () => {
		const yes = await confirmAction({
			title: t("mods:revokeConfirm", { mod: mod.name }),
			text: t("mods:revokeText"),
			confirmLabel: t("mods:revoke"),
			tone: "danger",
		});
		if (yes) await run(() => revokeMod(mod.id));
	};
	const uninstall = async () => {
		const yes = await confirmAction({
			title: t("mods:uninstallConfirm", { mod: mod.name }),
			text: t("mods:uninstallText"),
			confirmLabel: t("mods:uninstall"),
			tone: "danger",
		});
		if (yes) await run(() => uninstallMod(mod.id));
	};

	const show = (next: Panel) => {
		setPanel(next);
		if (reviewing) onReviewed();
	};
	const toggle = (next: Panel) => show(panel === next ? "none" : next);
	const closeReview = () => {
		show("none");
		document.getElementById(reviewButton)?.focus();
	};

	const menu = (): MenuSpec => ({
		label: t("mods:actionsFor", { mod: mod.name }),
		items: [
			...(mod.grantedBy
				? [{ id: "revoke", label: t("mods:revoke"), icon: "lock" as const, onSelect: () => void revoke() }]
				: []),
			{
				id: "uninstall",
				label: t("mods:uninstall"),
				icon: "trash",
				danger: true,
				separatorBefore: mod.grantedBy !== null,
				onSelect: () => void uninstall(),
			},
		],
	});

	return (
		<ListRow
			data-testid="mod"
			data-mod-id={mod.id}
			leading="puzzle"
			title={mod.name}
			badges={
				<>
					<Badge tone={status.tone}>{status.text}</Badge>
					<Badge outline data-trust={trust}>
						{t(`mods:trust.${trust}`)}
					</Badge>
				</>
			}
			meta={<ModFacts mod={mod} />}
			error={problemsOf(mod, failure)}
			{...contextMenuTrigger(() => (busy ? null : menu()))}
			actions={
				<div ref={actions} className="contents">
					{granted && !mod.pendingUpdate ? (
						<Switch
							hideLabel
							label={t("mods:enableLabel", { mod: mod.name })}
							checked={mod.enabled}
							busy={busy}
							onChange={(enabled) => void run(() => setEnabled(mod.id, enabled))}
						/>
					) : null}
					<Button
						id={reviewButton}
						size="sm"
						variant={needsReview ? "primary" : "neutral"}
						disabled={busy}
						aria-expanded={panel === "review"}
						onClick={() => toggle("review")}
					>
						{needsReview ? t("mods:review") : t("mods:permissions")}
					</Button>
					{mod.ui.settings > 0 && granted ? (
						<Button size="sm" disabled={busy} aria-expanded={panel === "settings"} onClick={() => toggle("settings")}>
							{t("mods:settings")}
						</Button>
					) : null}
					<RowMenu label={t("mods:actionsFor", { mod: mod.name })} getMenu={menu} busy={busy} />
				</div>
			}
		>
			{panel === "none" ? null : (
				<div className="mt-2 border-t border-line pt-4">
					{panel === "review" ? (
						<ConsentReview
							key={reviewKey(mod)}
							mod={mod}
							onCancel={closeReview}
							onApproved={() => {
								setFailure(null);
								closeReview();
								onChanged();
							}}
						/>
					) : (
						<ModSettingsForm key={mod.contentHash} modId={mod.id} modName={mod.name} />
					)}
				</div>
			)}
		</ListRow>
	);
}
