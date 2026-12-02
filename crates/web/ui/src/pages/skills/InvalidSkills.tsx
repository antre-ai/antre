// ── Skills whose SKILL.md could not be loaded ────────────────
import type { VNode } from "preact";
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
	return (
		<section
			className="flex flex-col gap-2 rounded-lg border border-[var(--error)] p-3"
			aria-labelledby="invalid-skills-title"
			data-testid="invalid-skills"
		>
			<h3 id="invalid-skills-title" className="m-0 text-sm font-medium text-[var(--error)]">
				{t("skills:invalid.title", { count: skills.length })}
			</h3>
			<p className="m-0 text-xs text-[var(--muted)]">{t("skills:invalid.hint")}</p>
			<ul className="m-0 flex list-none flex-col gap-2 p-0">
				{skills.map((skill) => (
					<li key={skill.path} className="flex flex-col gap-1">
						<span className="text-sm font-medium text-[var(--text-strong)]">{folderName(skill.path)}</span>
						<code className="break-all text-xs text-[var(--muted)]">{skill.path}/SKILL.md</code>
						<span className="break-words text-xs text-[var(--error)]">{skill.error}</span>
					</li>
				))}
			</ul>
		</section>
	);
}
