// ── Model, account, effort and fast mode behind one chip on phones ─
//
// Narrow screens hide the pickers of the composer (CSS) and show this chip,
// so that its bar never wraps the send button onto its own line.

import type { VNode } from "preact";
import { RadioGroup, Switch } from "../../components/ui/Checkbox";
import { ChipButton } from "../../components/ui/Chip";
import { Dialog } from "../../components/ui/Dialog";
import { Fieldset } from "../../components/ui/Field";
import { Icon } from "../../components/ui/Icon";
import { OptionList } from "../../components/ui/OptionList";
import { isPhone } from "../../components/ui/viewport";
import { fastModeEnabled, toggleFastMode } from "../../fast-mode-toggle";
import { useTranslation } from "../../i18n";
import { modelChoiceBlocked, modelPickerOpen } from "../../models";
import { canChooseEffort, EFFORT_VALUES, effortChoiceBlocked, effortLabel, selectEffort } from "../../reasoning-toggle";
import { modelStore } from "../../stores/model-store";
import { currentChoice } from "./pickers/ModelPicker";
import {
	loadProviderNames,
	modelChoices,
	noModelStatus,
	pickModelOrAgent,
	rememberFolding,
} from "./pickers/model-choices";
import { SessionAccountSelect, sessionAccountName } from "./SessionAccount";

function close(): void {
	modelPickerOpen.value = false;
}

function SettingsSheet(): VNode {
	const { t } = useTranslation("chat");
	const { options, groups } = modelChoices();
	const blocked = modelChoiceBlocked();
	return (
		<Dialog open onClose={close} title={t("composerSettings.title")}>
			<Fieldset legend={t("composerSettings.model")}>
				<OptionList
					className="composer-settings__models"
					label={t("composerSettings.model")}
					options={blocked ? [] : options}
					status={blocked || noModelStatus()}
					groups={groups}
					onFold={rememberFolding}
					value={currentChoice(t).value}
					searchLabel={t("modelSelector.search")}
					onPick={(value) => {
						pickModelOrAgent(value);
						close();
					}}
				/>
			</Fieldset>
			<SessionAccountSelect look="list" />
			{canChooseEffort() ? (
				<RadioGroup
					inline
					label={t("reasoningTooltip")}
					value={modelStore.reasoningEffort.value}
					onChange={selectEffort}
					disabled={effortChoiceBlocked()}
					options={EFFORT_VALUES.map((value) => ({ value, label: effortLabel(value) }))}
				/>
			) : null}
			{modelStore.selectedModel.value?.supportsFastMode ? (
				<Switch label={t("fastMode.label")} checked={fastModeEnabled.value} onChange={() => void toggleFastMode()} />
			) : null}
		</Dialog>
	);
}

export function ComposerSettings(): VNode {
	const { t } = useTranslation("chat");
	const open = modelPickerOpen.value && isPhone();
	const model = modelStore.selectedModel.value;
	const effort = canChooseEffort() ? modelStore.reasoningEffort.value : "";
	const choice = currentChoice(t);
	const name = [choice.text, sessionAccountName()].filter(Boolean).join(" · ");
	const fast = !!model?.supportsFastMode && fastModeEnabled.value;
	return (
		<>
			<ChipButton
				className="composer-settings-chip"
				look={choice.missing ? "todo" : "default"}
				popup="dialog"
				expanded={open}
				icon={fast ? <Icon name="bolt" size="sm" className="text-lake" /> : undefined}
				title={t("composerSettings.title")}
				onClick={() => {
					loadProviderNames();
					modelPickerOpen.value = true;
				}}
			>
				<span className="composer-settings-chip__text">
					<span>{name}</span>
					{effort ? <span>{`\u00a0· ${effortLabel(effort)}`}</span> : null}
				</span>
				{fast ? <span className="sr-only"> · {t("fastMode.label")}</span> : null}
			</ChipButton>
			{open ? <SettingsSheet /> : null}
		</>
	);
}
