// ── What one skill is, and its SKILL.md ──────────────────────

import { useSignal } from "@preact/signals";
import type { RefObject, VNode } from "preact";
import { Button } from "../../components/ui/Button";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { IconButton } from "../../components/ui/IconButton";
import { KeyValue, type KeyValueItem } from "../../components/ui/KeyValue";
import { Prose } from "../../components/ui/Prose";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { Markdown } from "../../markdown/MarkdownView";
import * as S from "../../state";
import { isDiscoveredSource } from "../../types/skill-source";
import { confirmDeleteSkill, fetchAll, type SkillDetail, shortSha, showFailure } from "./store";

function facts(detail: SkillDetail): KeyValueItem[] {
	const { author, version, commit_sha: commit, homepage } = detail;
	const items: KeyValueItem[] = [];
	if (author) items.push({ label: t("skills:author"), value: author });
	if (version) items.push({ label: t("skills:version"), value: version, mono: true });
	if (commit) items.push({ label: t("skills:commit"), value: shortSha(commit), mono: true, copy: commit });
	if (homepage)
		items.push({
			label: t("skills:homepage"),
			value: <ExternalLink href={homepage}>{homepage.replace(/^https?:\/\//, "")}</ExternalLink>,
		});
	return items;
}

interface SkillDetailPanelProps {
	detail: SkillDetail;
	source?: string;
	onClose: () => void;
	/** The skill was enabled, disabled or deleted. */
	onChanged: () => void;
	/** Gets the focus when the panel takes the place of what opened it. */
	panelRef?: RefObject<HTMLDivElement | null>;
}

export function SkillDetailPanel({ detail, source, onClose, onChanged, panelRef }: SkillDetailPanelProps): VNode {
	const busy = useSignal(false);
	const { name, enabled, body } = detail;
	const items = facts(detail);
	const deletes = isDiscoveredSource(detail.source) && !!enabled;

	async function toggle(): Promise<void> {
		if (!S.connected || busy.value) return;
		if (deletes && !(await confirmDeleteSkill(name))) return;
		busy.value = true;
		const res = await sendRpc(enabled ? "skills.skill.disable" : "skills.skill.enable", { source, skill: name });
		busy.value = false;
		if (!res?.ok) {
			showFailure(res);
			return;
		}
		fetchAll();
		if (deletes) onClose();
		else onChanged();
	}

	let action = t("skills:install");
	if (deletes) action = t("common:actions.delete");
	else if (enabled) action = t("common:actions.disable");

	return (
		<div ref={panelRef} tabIndex={-1} className="flex flex-col gap-3 pt-2 outline-none">
			<div className="flex flex-wrap items-center gap-2">
				<h4 className="min-w-0 flex-1 break-words font-code text-label text-ink-strong">
					{detail.display_name || name}
				</h4>
				<Button
					size="sm"
					variant={deletes ? "danger" : enabled ? "neutral" : "primary"}
					busy={busy.value}
					disabledReason={deletes && detail.protected ? t("skills:protectedCannotDelete", { name }) : undefined}
					onClick={() => void toggle()}
				>
					{action}
				</Button>
				<IconButton icon="x" label={t("common:actions.close")} onClick={onClose} />
			</div>
			{items.length ? <KeyValue items={items} /> : null}
			{detail.description ? <p className="text-body">{detail.description}</p> : null}
			{body ? (
				<>
					<div className="text-small text-ink-muted">{t("skills:skillMdSource")}</div>
					<section
						aria-label={t("skills:skillMdSource")}
						className="max-h-96 overflow-y-auto rounded-corner-m border border-line bg-ground p-4"
						// biome-ignore lint/a11y/noNoninteractiveTabindex: the region scrolls, which the keyboard must reach.
						tabIndex={0}
					>
						<Prose size="sm">
							<Markdown text={body} />
						</Prose>
					</section>
				</>
			) : null}
		</div>
	);
}
