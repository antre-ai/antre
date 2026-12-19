// ── Pin and lock the skills the learning loop manages ─────────

import type { VNode } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Badge } from "../../../components/ui/Badge";
import { RetryNotice, RowFailure } from "../../../components/ui/Failures";
import { List, ListRow } from "../../../components/ui/List";
import { contextMenuTrigger, MenuButton, type MenuSpec } from "../../../components/ui/Menu";
import { EmptyState, Loading } from "../../../components/ui/States";
import { t, useTranslation } from "../../../i18n";
import { useFailures } from "../../../outcomes";
import { fetchOrThrow, reasonOf } from "../../../refusal";
import { type LearningStatus, learningApi, learningRevision } from "../../../stores/learning-store";
import { SkillSource } from "../../../types/skill-source";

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
	const res = await fetchOrThrow("/api/skills", undefined, t("skills:loadFailed"));
	const data = (await res.json()) as SkillsResponse;
	return (data.skills ?? []).filter((skill) => skill.source === SkillSource.Personal).map((skill) => skill.name);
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
	const failures = useFailures();
	const revision = learningRevision.value;

	const load = useCallback(() => {
		Promise.all([learningApi.status(), personalSkills()])
			.then(([status, names]) => {
				setRows(rowsFrom(status, names));
				setError("");
			})
			.catch((err: Error) => setError(reasonOf(err)));
	}, []);

	useEffect(load, [load, revision]);

	const setFlag = async (row: SkillRow, flag: "pinned" | "locked", value: boolean) => {
		failures.set(row.name, null);
		try {
			await learningApi.setSkill(row.name, { [flag]: value });
			setRows(
				(current) => current?.map((item) => (item.name === row.name ? { ...item, [flag]: value } : item)) ?? null,
			);
		} catch (err) {
			const { message } = err as Error;
			failures.set(row.name, message, t("errors.about", { target: row.name, error: message }));
		}
	};

	const menuFor = (row: SkillRow): MenuSpec => ({
		label: t("skills.menuLabel", { skill: row.name }),
		items: [
			{
				id: "pin",
				label: row.pinned ? t("skills.unpin") : t("skills.pin"),
				description: row.pinned ? undefined : t("skills.pinHelp"),
				icon: "pin",
				onSelect: () => void setFlag(row, "pinned", !row.pinned),
			},
			{
				id: "lock",
				label: row.locked ? t("skills.unlock") : t("skills.lock"),
				description: row.locked ? undefined : t("skills.lockHelp"),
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

	const notLoaded = error ? (
		<RetryNotice title={t("errors.load")} onRetry={load}>
			{error}
		</RetryNotice>
	) : null;
	if (!rows) return notLoaded ?? <Loading block />;

	return (
		<div className="flex flex-col gap-3">
			{notLoaded}
			<p className="text-small text-ink-muted">{t("skills.help")}</p>
			{rows.length === 0 ? (
				<EmptyState icon="book" title={t("skills.empty")} />
			) : (
				<List label={t("skills.listLabel")}>
					{rows.map((row) => {
						const failure = failures.of(row.name);
						return (
							<ListRow
								key={row.name}
								title={row.name}
								badges={
									<>
										{row.pinned ? <Badge icon="pin">{t("skills.pinned")}</Badge> : null}
										{row.locked ? <Badge icon="lock">{t("skills.locked")}</Badge> : null}
										{row.stale ? <Badge tone="warn">{t("skills.staleBadge")}</Badge> : null}
									</>
								}
								error={failure ? <RowFailure>{failure}</RowFailure> : null}
								actions={<MenuButton label={t("skills.menuLabel", { skill: row.name })} getMenu={() => menuFor(row)} />}
								{...contextMenuTrigger(() => menuFor(row))}
							/>
						);
					})}
				</List>
			)}
		</div>
	);
}
