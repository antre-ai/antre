// ── One installed mod ────────────────────────────────────────

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge, type Tone } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Switch } from "../../../components/ui/Checkbox";
import { ListRow } from "../../../components/ui/List";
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

function problemsOf(mod: ModInfo): VNode | null {
	const problems = mod.dependencies.filter((dependency) => dependency.problem);
	if (!(problems.length || mod.error)) return null;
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
			{mod.error ? <div role="alert">{mod.error}</div> : null}
		</>
	);
}

export function ModCard({ mod, reviewing, onChanged }: ModCardProps): VNode {
	const [panel, setPanel] = useState<Panel>(reviewing ? "review" : "none");
	const [busy, setBusy] = useState(false);
	const status = statusOf(mod);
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

	const toggle = (next: Panel) => setPanel(panel === next ? "none" : next);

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
			error={problemsOf(mod)}
			actions={
				<>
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
					{mod.grantedBy ? (
						<Button size="sm" disabled={busy} onClick={() => void run(() => revokeMod(mod.id))}>
							{t("mods:revoke")}
						</Button>
					) : null}
					<Button size="sm" variant="danger" disabled={busy} onClick={() => void uninstall()}>
						{t("mods:uninstall")}
					</Button>
				</>
			}
		>
			{panel === "none" ? null : (
				<div className="mt-2 border-t border-line pt-4">
					{panel === "review" ? (
						<ConsentReview
							mod={mod}
							onCancel={() => setPanel("none")}
							onDone={(error) => {
								if (!error) setPanel("none");
								onChanged(error);
							}}
						/>
					) : (
						<ModSettingsForm modId={mod.id} modName={mod.name} />
					)}
				</div>
			)}
		</ListRow>
	);
}
