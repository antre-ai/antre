// ── `[learning]` settings: switches, review and curator tuning ─

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { CheckboxField, Loading, SaveButton, SubHeading, TextField, useSaveState } from "../../../components/forms";
import { useTranslation } from "../../../i18n";
import { type LearningConfig, learningApi } from "../../../stores/learning-store";

function toNumber(value: string, fallback: number): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function LearningSettingsTab(): VNode {
	const { t } = useTranslation("learning");
	const [config, setConfig] = useState<LearningConfig | null>(null);
	const [restartRequired, setRestartRequired] = useState(false);
	const [loadError, setLoadError] = useState("");
	const save = useSaveState();

	useEffect(() => {
		learningApi
			.config()
			.then((view) => {
				setConfig(view.config);
				setRestartRequired(view.restartRequired);
			})
			.catch((err: Error) => setLoadError(err.message));
	}, []);

	if (loadError) return <p className="learning-notice learning-notice-error">{loadError}</p>;
	if (!config) return <Loading message={t("loading")} />;

	const set = (patch: Partial<LearningConfig>) => setConfig({ ...config, ...patch });
	const setReview = (patch: Partial<LearningConfig["review"]>) => set({ review: { ...config.review, ...patch } });
	const setCurator = (patch: Partial<LearningConfig["curator"]>) => set({ curator: { ...config.curator, ...patch } });
	const off = !config.enabled;

	const onSave = async (event: Event) => {
		event.preventDefault();
		save.setSaving(true);
		save.setError(null);
		try {
			const model = config.model?.trim() || null;
			const view = await learningApi.saveConfig({ ...config, model });
			setConfig(view.config);
			setRestartRequired(view.restartRequired);
			save.flashSaved();
		} catch (err) {
			save.setError((err as Error).message);
		} finally {
			save.setSaving(false);
		}
	};

	return (
		<form className="flex flex-col gap-4 max-w-form" onSubmit={onSave}>
			{restartRequired ? (
				<p className="learning-notice learning-notice-warn" role="status">
					{t("settings.restartRequired")}
				</p>
			) : null}
			<div>
				<CheckboxField
					id="learning-enabled"
					label={t("settings.enabled")}
					checked={config.enabled}
					onChange={(enabled) => set({ enabled })}
				/>
				<p className="text-small text-ink-muted ml-6">{t("settings.enabledHelp")}</p>
			</div>
			<div>
				<CheckboxField
					id="learning-write-approval"
					label={t("settings.writeApproval")}
					checked={config.write_approval}
					disabled={off}
					onChange={(write_approval) => set({ write_approval })}
				/>
				<p className="text-small text-ink-muted ml-6">{t("settings.writeApprovalHelp")}</p>
			</div>
			<TextField
				id="learning-model"
				label={t("settings.model")}
				value={config.model ?? ""}
				placeholder={t("settings.modelPlaceholder")}
				help={t("settings.modelHelp")}
				disabled={off}
				monospace
				onInput={(model) => set({ model })}
			/>

			<section aria-label={t("settings.review")}>
				<SubHeading title={t("settings.review")} />
				<CheckboxField
					id="learning-review-enabled"
					label={t("settings.reviewEnabled")}
					checked={config.review.enabled}
					disabled={off}
					onChange={(enabled) => setReview({ enabled })}
				/>
				<CheckboxField
					id="learning-review-skills"
					label={t("settings.reviewSkills")}
					checked={config.review.skills}
					disabled={off}
					onChange={(skills) => setReview({ skills })}
				/>
				<CheckboxField
					id="learning-review-memory"
					label={t("settings.reviewMemory")}
					checked={config.review.memory}
					disabled={off}
					onChange={(memory) => setReview({ memory })}
				/>
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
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
			</section>

			<section aria-label={t("settings.curator")}>
				<SubHeading title={t("settings.curator")} />
				<CheckboxField
					id="learning-curator-enabled"
					label={t("settings.curatorEnabled")}
					checked={config.curator.enabled}
					disabled={off}
					onChange={(enabled) => setCurator({ enabled })}
				/>
				<CheckboxField
					id="learning-consolidate"
					label={t("settings.consolidate")}
					checked={config.curator.consolidate}
					disabled={off}
					onChange={(consolidate) => setCurator({ consolidate })}
				/>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2">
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
			</section>

			<div className="flex items-center gap-3">
				<SaveButton
					type="submit"
					saving={save.saving}
					saved={save.saved}
					label={t("settings.save")}
					savingLabel={t("settings.saving")}
					savedLabel={t("settings.saved")}
				/>
				{save.error ? (
					<span className="text-small text-[var(--error)]" role="alert">
						{save.error}
					</span>
				) : null}
			</div>
		</form>
	);
}
