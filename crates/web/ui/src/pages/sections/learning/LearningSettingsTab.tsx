// ── `[learning]` settings: switches, review and curator tuning ─

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Actions } from "../../../components/ui/Card";
import { Checkbox } from "../../../components/ui/Checkbox";
import { RetryNotice } from "../../../components/ui/Failures";
import { TextField } from "../../../components/ui/Input";
import { FormMessage, Notice } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { SaveButton, useSaveState } from "../../../components/ui/SaveButton";
import { Loading } from "../../../components/ui/States";
import { useTranslation } from "../../../i18n";
import { reasonOf } from "../../../refusal";
import { type LearningConfig, learningApi } from "../../../stores/learning-store";
import { LearningModelField } from "./LearningModelField";

function toNumber(value: string, fallback: number): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function LearningSettingsTab(): VNode {
	const { t } = useTranslation("learning");
	const [config, setConfig] = useState<LearningConfig | null>(null);
	const [restartRequired, setRestartRequired] = useState(false);
	const [loadError, setLoadError] = useState("");
	const save = useSaveState(t("title"));

	const load = () => {
		setLoadError("");
		learningApi
			.config()
			.then((view) => {
				setConfig(view.config);
				setRestartRequired(view.restartRequired);
			})
			.catch((err: Error) => setLoadError(reasonOf(err)));
	};
	useEffect(load, []);

	if (loadError) {
		return (
			<RetryNotice title={t("errors.load")} onRetry={load}>
				{loadError}
			</RetryNotice>
		);
	}
	if (!config) return <Loading block />;

	const set = (patch: Partial<LearningConfig>) => setConfig({ ...config, ...patch });
	const setReview = (patch: Partial<LearningConfig["review"]>) => set({ review: { ...config.review, ...patch } });
	const setCurator = (patch: Partial<LearningConfig["curator"]>) => set({ curator: { ...config.curator, ...patch } });
	const off = !config.enabled;

	const onSave = async (event: Event) => {
		event.preventDefault();
		save.setSaving(true);
		save.setError(null);
		try {
			const view = await learningApi.saveConfig({ ...config, model: config.model || null });
			setConfig(view.config);
			setRestartRequired(view.restartRequired);
			save.flashSaved();
		} catch (err) {
			save.setError(reasonOf(err));
		} finally {
			save.setSaving(false);
		}
	};

	return (
		<form className="flex flex-col gap-6" onSubmit={onSave}>
			{/* In the page before its text, or it is not announced; out of the flow while empty, to take no gap. */}
			<div role="status" className="empty:absolute">
				{restartRequired ? <Notice tone="warn">{t("settings.restartRequired")}</Notice> : null}
			</div>
			<div className="flex flex-col gap-4">
				<Checkbox
					id="learning-enabled"
					label={t("settings.enabled")}
					hint={t("settings.enabledHelp")}
					checked={config.enabled}
					onChange={(enabled) => set({ enabled })}
				/>
				<Checkbox
					id="learning-write-approval"
					label={t("settings.writeApproval")}
					hint={t("settings.writeApprovalHelp")}
					checked={config.write_approval}
					disabled={off}
					onChange={(write_approval) => set({ write_approval })}
				/>
				<LearningModelField value={config.model ?? ""} disabled={off} onChange={(model) => set({ model })} />
			</div>
			<Section title={t("settings.review")}>
				<Checkbox
					id="learning-review-enabled"
					label={t("settings.reviewEnabled")}
					checked={config.review.enabled}
					disabled={off}
					onChange={(enabled) => setReview({ enabled })}
				/>
				<Checkbox
					id="learning-review-skills"
					label={t("settings.reviewSkills")}
					checked={config.review.skills}
					disabled={off}
					onChange={(skills) => setReview({ skills })}
				/>
				<Checkbox
					id="learning-review-memory"
					label={t("settings.reviewMemory")}
					checked={config.review.memory}
					disabled={off}
					onChange={(memory) => setReview({ memory })}
				/>
				<div className="grid grid-cols-1 sm:grid-cols-3 items-end gap-4">
					<TextField
						id="learning-every-turns"
						type="number"
						label={t("settings.everyUserTurns")}
						value={String(config.review.every_user_turns)}
						disabled={off}
						onInput={(value) => setReview({ every_user_turns: toNumber(value, config.review.every_user_turns) })}
					/>
					<TextField
						id="learning-every-tools"
						type="number"
						label={t("settings.everyToolCalls")}
						value={String(config.review.every_tool_calls)}
						disabled={off}
						onInput={(value) => setReview({ every_tool_calls: toNumber(value, config.review.every_tool_calls) })}
					/>
					<TextField
						id="learning-max-changes"
						type="number"
						label={t("settings.maxChanges")}
						value={String(config.review.max_changes)}
						disabled={off}
						onInput={(value) => setReview({ max_changes: toNumber(value, config.review.max_changes) })}
					/>
				</div>
			</Section>
			<Section title={t("settings.curator")}>
				<Checkbox
					id="learning-curator-enabled"
					label={t("settings.curatorEnabled")}
					checked={config.curator.enabled}
					disabled={off}
					onChange={(enabled) => setCurator({ enabled })}
				/>
				<Checkbox
					id="learning-consolidate"
					label={t("settings.consolidate")}
					checked={config.curator.consolidate}
					disabled={off}
					onChange={(consolidate) => setCurator({ consolidate })}
				/>
				<div className="grid grid-cols-1 sm:grid-cols-2 items-end gap-4">
					<TextField
						id="learning-interval"
						type="number"
						label={t("settings.intervalHours")}
						value={String(config.curator.interval_hours)}
						disabled={off}
						onInput={(value) => setCurator({ interval_hours: toNumber(value, config.curator.interval_hours) })}
					/>
					<TextField
						id="learning-idle"
						type="number"
						label={t("settings.minIdleHours")}
						value={String(config.curator.min_idle_hours)}
						disabled={off}
						onInput={(value) => setCurator({ min_idle_hours: toNumber(value, config.curator.min_idle_hours) })}
					/>
					<TextField
						id="learning-stale"
						type="number"
						label={t("settings.staleAfterDays")}
						value={String(config.curator.stale_after_days)}
						disabled={off}
						onInput={(value) => setCurator({ stale_after_days: toNumber(value, config.curator.stale_after_days) })}
					/>
					<TextField
						id="learning-archive"
						type="number"
						label={t("settings.archiveAfterDays")}
						value={String(config.curator.archive_after_days)}
						disabled={off}
						onInput={(value) => setCurator({ archive_after_days: toNumber(value, config.curator.archive_after_days) })}
					/>
				</div>
			</Section>
			<Actions>
				<SaveButton type="submit" saving={save.saving} saved={save.saved} />
				<FormMessage error={save.error} />
			</Actions>
		</form>
	);
}
