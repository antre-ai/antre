// ── Pin and lock the skills the learning loop manages ─────────

import type { VNode } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../../components/ContextMenu";
import { Badge, EmptyState, Loading } from "../../../components/forms";
import { useTranslation } from "../../../i18n";
import { type LearningStatus, learningApi, learningRevision } from "../../../stores/learning-store";
import { SkillSource } from "../../../types/skill-source";
import { showToast } from "../../../ui";

interface SkillRow {
	name: string;
	pinned: boolean;
	locked: boolean;
	stale: boolean;
}

interface SkillsResponse {
	skills?: Array<{ name: string; source?: string }>;
}

async function personalSkills(): Promise<string[]> {
	try {
		const res = await fetch("/api/skills");
		if (!res.ok) return [];
		const data = (await res.json()) as SkillsResponse;
		return (data.skills ?? []).filter((skill) => skill.source === SkillSource.Personal).map((skill) => skill.name);
	} catch {
		return [];
	}
}

function rowsFrom(status: LearningStatus, names: string[]): SkillRow[] {
	const all = new Set([...names, ...status.pinned_skills, ...status.locked_skills, ...status.stale_skills]);
	return [...all].sort().map((name) => ({
		name,
		pinned: status.pinned_skills.includes(name),
		locked: status.locked_skills.includes(name),
		stale: status.stale_skills.includes(name),
	}));
}

interface SkillsTabProps {
	onShowHistory: (skill: string) => void;
}

export function SkillsTab({ onShowHistory }: SkillsTabProps): VNode {
	const { t } = useTranslation("learning");
	const [rows, setRows] = useState<SkillRow[] | null>(null);
	const [error, setError] = useState("");
	const revision = learningRevision.value;

	const load = useCallback(() => {
		Promise.all([learningApi.status(), personalSkills()])
			.then(([status, names]) => {
				setRows(rowsFrom(status, names));
				setError("");
			})
			.catch((err: Error) => setError(err.message));
	}, []);

	useEffect(load, [load, revision]);

	const setFlag = async (row: SkillRow, flag: "pinned" | "locked", value: boolean) => {
		try {
			await learningApi.setSkill(row.name, { [flag]: value });
			setRows(
				(current) => current?.map((item) => (item.name === row.name ? { ...item, [flag]: value } : item)) ?? null,
			);
		} catch (err) {
			showToast((err as Error).message, "error");
		}
	};

	const menuFor = (row: SkillRow): MenuSpec => ({
		label: t("skills.menuLabel", { skill: row.name }),
		items: [
			{
				id: "pin",
				label: row.pinned ? t("skills.unpin") : t("skills.pin"),
				icon: "icon-list-plus",
				onSelect: () => void setFlag(row, "pinned", !row.pinned),
			},
			{
				id: "lock",
				label: row.locked ? t("skills.unlock") : t("skills.lock"),
				icon: "icon-lock",
				onSelect: () => void setFlag(row, "locked", !row.locked),
			},
			{
				id: "history",
				label: t("skills.history"),
				icon: "icon-activity",
				separatorBefore: true,
				onSelect: () => onShowHistory(row.name),
			},
		],
	});

	if (error) return <p className="learning-notice learning-notice-error">{error}</p>;
	if (!rows) return <Loading message={t("loading")} />;

	return (
		<div className="learning-list-col">
			<p className="text-small text-ink-muted max-w-[640px]">{t("skills.help")}</p>
			{rows.length === 0 ? (
				<EmptyState message={t("skills.empty")} />
			) : (
				<ul className="learning-list" aria-label={t("skills.listLabel")}>
					{rows.map((row) => (
						<li key={row.name} className="learning-row" {...contextMenuTrigger(() => menuFor(row))}>
							<div className="learning-row-main">
								<span className="learning-row-title">
									<span className="truncate">{row.name}</span>
									{row.stale ? <Badge label={t("skills.staleBadge")} variant="warning" /> : null}
								</span>
							</div>
							<div className="learning-row-toggles">
								<button
									type="button"
									className="learning-toggle"
									aria-pressed={row.pinned}
									aria-label={t("skills.pinFor", { skill: row.name })}
									title={t("skills.pinHelp")}
									onClick={() => void setFlag(row, "pinned", !row.pinned)}
								>
									{t("skills.pinned")}
								</button>
								<button
									type="button"
									className="learning-toggle"
									aria-pressed={row.locked}
									aria-label={t("skills.lockFor", { skill: row.name })}
									title={t("skills.lockHelp")}
									onClick={() => void setFlag(row, "locked", !row.locked)}
								>
									{t("skills.locked")}
								</button>
							</div>
							<MenuButton label={t("skills.menuLabel", { skill: row.name })} getMenu={() => menuFor(row)} />
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
