// ── Model, reasoning and fast mode behind one chip on phones ─
//
// Narrow screens hide the three composer controls (CSS) and show this chip,
// so the composer bar never wraps the send button onto its own line.

import { render } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import { fastModeEnabled, toggleFastMode } from "../../fast-mode-toggle";
import { t } from "../../i18n";
import { modelDisplayLabel, selectModel } from "../../models";
import { EFFORT_VALUES, effortLabel, selectEffort } from "../../reasoning-toggle";
import { choicesFor, providerOfModel } from "../../stores/account-store";
import { modelStore } from "../../stores/model-store";
import { sessionStore } from "../../stores/session-store";
import { targetValue } from "../../typed-events";
import { SessionAccountSelect, sessionAccountName } from "./SessionAccount";

/** More rows than this and the list asks for a search first. */
const MAX_LISTED_MODELS = 50;

function chipLabel(): string {
	const model = modelStore.selectedModel.value;
	if (!model) return modelStore.loaded.value ? t("chat:modelSelector.noModel") : t("chat:modelSelector.loading");
	const effort = modelStore.supportsReasoning.value ? modelStore.reasoningEffort.value : "";
	return [modelDisplayLabel(model), sessionAccountName(), effort ? effortLabel(effort) : ""]
		.filter(Boolean)
		.join(" · ");
}

interface SheetProps {
	onClose: () => void;
}

function SettingsSheet({ onClose }: SheetProps) {
	const [query, setQuery] = useState("");
	const selected = modelStore.selectedModel.value;
	const external = !!sessionStore.activeSession.value?.external_agent_kind;
	const restoring = sessionStore.refreshInProgressKey.value === sessionStore.activeSessionKey.value;
	const showReasoning = modelStore.supportsReasoning.value && !external;
	const showAccounts = !external && !!choicesFor(providerOfModel(selected?.id));
	const showFast = !!selected?.supportsFastMode;
	const needle = query.trim().toLowerCase();
	const models = modelStore.models.value
		.filter((model) => !needle || `${modelDisplayLabel(model)} ${model.id}`.toLowerCase().includes(needle))
		.slice(0, MAX_LISTED_MODELS);

	useLayoutEffect(() => {
		// Capture phase: the chat's own Escape handlers must not see it first.
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			onClose();
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);

	return (
		<div className="composer-sheet-layer">
			<button
				type="button"
				className="composer-sheet-backdrop"
				aria-label={t("common:actions.close")}
				onClick={onClose}
			/>
			<div className="composer-sheet" role="dialog" aria-modal="true" aria-label={t("chat:composerSettings.title")}>
				<span className="composer-sheet-grip" aria-hidden="true" />
				<h2 className="composer-sheet-heading">{t("chat:composerSettings.model")}</h2>
				<input
					type="search"
					className="composer-sheet-search"
					placeholder={t("chat:modelSelector.search")}
					aria-label={t("chat:modelSelector.search")}
					value={query}
					onInput={(event) => setQuery(targetValue(event))}
				/>
				<div className="composer-sheet-models">
					{models.map((model) => (
						<button
							key={model.id}
							type="button"
							className="composer-sheet-model"
							aria-pressed={model.id === selected?.id}
							disabled={restoring}
							onClick={() => {
								selectModel(model);
								onClose();
							}}
						>
							<span className="truncate">{modelDisplayLabel(model)}</span>
							<span className="composer-sheet-provider">{model.provider}</span>
						</button>
					))}
				</div>
				{showAccounts ? (
					<>
						<h2 className="composer-sheet-heading">{t("chat:account.label")}</h2>
						<SessionAccountSelect look="list" />
					</>
				) : null}
				{showReasoning ? (
					<>
						<h2 className="composer-sheet-heading">{t("chat:reasoningTooltip")}</h2>
						<fieldset className="composer-sheet-efforts" aria-label={t("chat:reasoningTooltip")}>
							{EFFORT_VALUES.map((effort) => (
								<button
									key={effort || "off"}
									type="button"
									aria-pressed={effort === modelStore.reasoningEffort.value}
									disabled={restoring}
									onClick={() => selectEffort(effort)}
								>
									{effortLabel(effort)}
								</button>
							))}
						</fieldset>
					</>
				) : null}
				{showFast ? (
					<button
						type="button"
						role="switch"
						className="composer-sheet-switch"
						aria-checked={fastModeEnabled.value}
						onClick={() => void toggleFastMode()}
					>
						<span className="icon icon-sm icon-bolt" aria-hidden="true" />
						<span className="an-grow text-left">{t("chat:fastMode.label")}</span>
						<span className="composer-sheet-toggle" aria-hidden="true" />
					</button>
				) : null}
			</div>
		</div>
	);
}

function ComposerSettings() {
	const [open, setOpen] = useState(false);
	const label = chipLabel();
	const fast = !!modelStore.selectedModel.value?.supportsFastMode && fastModeEnabled.value;
	return (
		<>
			<button
				type="button"
				className="model-combo-btn composer-settings-chip"
				aria-haspopup="dialog"
				aria-expanded={open}
				title={t("chat:composerSettings.title")}
				onClick={() => setOpen(true)}
			>
				<span className="truncate">{label}</span>
				{fast ? (
					<span
						className="icon icon-sm icon-bolt shrink-0 text-[var(--accent)]"
						role="img"
						aria-label={t("chat:fastMode.label")}
					/>
				) : null}
				<span className="icon icon-sm icon-chevron-down model-combo-chevron shrink-0" aria-hidden="true" />
			</button>
			{open ? <SettingsSheet onClose={() => setOpen(false)} /> : null}
		</>
	);
}

export function mountComposerSettings(container: HTMLElement): () => void {
	render(<ComposerSettings />, container);
	return () => render(null, container);
}
