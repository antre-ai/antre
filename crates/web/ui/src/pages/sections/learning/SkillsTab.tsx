// ── Pin and lock the skills the learning loop manages ─────────

import type { VNode } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { List, ListRow } from "../../../components/ui/List";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../components/ui/States";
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
				icon: "pin",
				onSelect: () => void setFlag(row, "pinned", !row.pinned),
			},
			{
				id: "lock",
				label: row.locked ? t("skills.unlock") : t("skills.lock"),
				icon: row.locked ? "lock-open" : "lock",
				onSelect: () => void setFlag(row, "locked", !row.locked),
			},
			{
				id: "history",
				label: t("skills.history"),
				icon: "activity",
				separatorBefore: true,
				onSelect: () => onShowHistory(row.name),
			},
		],
	});

	if (error) return <Notice tone="error">{error}</Notice>;
	if (!rows) return <Loading block />;

	return (
		<div className="flex flex-col gap-3">
			<p className="text-small text-ink-muted">{t("skills.help")}</p>
			{rows.length === 0 ? (
				<EmptyState icon="book" title={t("skills.empty")} />
			) : (
				<List label={t("skills.listLabel")}>
					{rows.map((row) => (
						<ListRow
							key={row.name}
							title={row.name}
							badges={row.stale ? <Badge tone="warn">{t("skills.staleBadge")}</Badge> : null}
							actions={
								<>
									<Button
										size="sm"
										icon="pin"
										pressed={row.pinned}
										aria-label={t("skills.pinFor", { skill: row.name })}
										title={t("skills.pinHelp")}
										onClick={() => void setFlag(row, "pinned", !row.pinned)}
									>
										{t("skills.pinned")}
									</Button>
									<Button
										size="sm"
										icon="lock"
										pressed={row.locked}
										aria-label={t("skills.lockFor", { skill: row.name })}
										title={t("skills.lockHelp")}
										onClick={() => void setFlag(row, "locked", !row.locked)}
									>
										{t("skills.locked")}
									</Button>
									<MenuButton label={t("skills.menuLabel", { skill: row.name })} getMenu={() => menuFor(row)} />
								</>
							}
							{...contextMenuTrigger(() => menuFor(row))}
						/>
					))}
				</List>
			)}
		</div>
	);
}
