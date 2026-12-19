// ── What one skill is, and its SKILL.md ──────────────────────

import type { VNode } from "preact";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { KeyValue, type KeyValueItem } from "../../components/ui/KeyValue";
import { Prose } from "../../components/ui/Prose";
import { t } from "../../i18n";
import { Markdown } from "../../markdown/MarkdownView";
import { type SkillDetail, shortSha } from "./store";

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

interface SkillFactsProps {
	detail: SkillDetail;
	/** What the row above already says of the skill. */
	described?: boolean;
}

export function SkillFacts({ detail, described }: SkillFactsProps): VNode {
	const items = facts(detail);
	const { description, body } = detail;
	return (
		<>
			{detail.protected ? (
				<p className="text-small text-ink-muted">{t("skills:protectedCannotDelete", { name: detail.name })}</p>
			) : null}
			{items.length ? <KeyValue items={items} /> : null}
			{description && !described ? <p className="text-body">{description}</p> : null}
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
		</>
	);
}
