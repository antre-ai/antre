import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Section } from "../../../components/ui/Page";
import { SliderField } from "../../../components/ui/Slider";
import { formatPercent } from "../../../format";
import { t } from "../../../i18n";
import { getPttKey, getVadSensitivity, setPttKey, setVadSensitivity } from "../../../voice-input";

const PTT_LABEL_ID = "voice-ptt-key-label";
const PTT_BUTTON_ID = "voice-ptt-key";

/** Takes the next key pressed anywhere on the page. */
function PttKeyPicker(): VNode {
	const [key, setKey] = useState(getPttKey());
	const [listening, setListening] = useState(false);
	const stopListening = useRef<(() => void) | null>(null);
	useEffect(() => () => stopListening.current?.(), []);

	function listen(): void {
		if (stopListening.current) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			event.preventDefault();
			event.stopPropagation();
			setKey(event.key);
			setPttKey(event.key);
			setListening(false);
			stopListening.current?.();
		};
		document.addEventListener("keydown", onKeyDown, true);
		stopListening.current = () => {
			document.removeEventListener("keydown", onKeyDown, true);
			stopListening.current = null;
		};
		setListening(true);
	}

	return (
		<Button id={PTT_BUTTON_ID} aria-labelledby={`${PTT_LABEL_ID} ${PTT_BUTTON_ID}`} onClick={listen}>
			{listening ? t("settings:voice.pressKey") : key}
		</Button>
	);
}

export function VoiceInputPanel(): VNode {
	const [sensitivity, setSensitivity] = useState(getVadSensitivity());
	return (
		<>
			<Section title={t("settings:voice.ptt")} hint={t("settings:voice.pttIntro")}>
				<div className="flex flex-wrap items-center gap-3">
					<span id={PTT_LABEL_ID} className="text-small font-medium text-ink">
						{t("settings:voice.pttKey")}
					</span>
					<PttKeyPicker />
				</div>
			</Section>
			<Section title={t("settings:voice.vad")} hint={t("settings:voice.vadIntro")}>
				<SliderField
					className="max-w-xs"
					label={t("settings:voice.sensitivity")}
					min={0}
					max={100}
					step={5}
					value={sensitivity}
					valueText={(value) => formatPercent(value / 100)}
					onInput={(value) => {
						setSensitivity(value);
						setVadSensitivity(value);
					}}
				/>
			</Section>
		</>
	);
}
