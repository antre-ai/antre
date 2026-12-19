// ── Skills whose SKILL.md could not be loaded ────────────────
import type { VNode } from "preact";
import { Notice } from "../../components/ui/Notice";
import { t } from "../../i18n";

export interface InvalidSkill {
	path: string;
	source: string;
	error: string;
}

interface InvalidSkillsProps {
	skills: InvalidSkill[];
}

function folderName(path: string): string {
	return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export function InvalidSkills({ skills }: InvalidSkillsProps): VNode | null {
	if (!skills.length) return null;
	const title = t("skills:invalid.title", { count: skills.length });
	return (
		<section aria-label={title} data-testid="invalid-skills">
			<Notice tone="error" live="off" title={title}>
				<p>{t("skills:invalid.hint")}</p>
				<ul className="mt-2 flex flex-col gap-2">
					{skills.map((skill) => (
						<li key={skill.path} className="flex flex-col gap-0.5">
							<span className="font-medium text-ink-strong">{folderName(skill.path)}</span>
							<code className="break-all font-code text-code-sm text-ink-muted">{skill.path}/SKILL.md</code>
							<span className="break-words text-state-error">{skill.error}</span>
						</li>
					))}
				</ul>
			</Notice>
		</section>
	);
}
