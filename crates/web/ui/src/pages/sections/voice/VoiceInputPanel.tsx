import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { Disclosure } from "../../../components/ui/Disclosure";
import { Kbd } from "../../../components/ui/Kbd";
import { KeyValue } from "../../../components/ui/KeyValue";
import { Section } from "../../../components/ui/Page";
import { SliderField } from "../../../components/ui/Slider";
import { formatPercent } from "../../../format";
import { t } from "../../../i18n";
import { getPttKey, getVadSensitivity, setPttKey, setVadSensitivity } from "../../../voice-input";

/** Takes the next key pressed anywhere on the page; Escape, or leaving the button, keeps the current one. */
function PttKeyPicker(): VNode {
	const [key, setKey] = useState(getPttKey());
	const [listening, setListening] = useState(false);
	const stopListening = useRef<(() => void) | null>(null);
	useEffect(() => () => stopListening.current?.(), []);

	function listen(): void {
		const onKeyDown = (event: KeyboardEvent): void => {
			event.preventDefault();
			event.stopPropagation();
			stopListening.current?.();
			if (event.key === "Escape") return;
			setKey(event.key);
			setPttKey(event.key);
		};
		document.addEventListener("keydown", onKeyDown, true);
		stopListening.current = () => {
			document.removeEventListener("keydown", onKeyDown, true);
			stopListening.current = null;
			setListening(false);
		};
		setListening(true);
	}

	return (
		<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
			<KeyValue items={[{ label: t("settings:voice.pttKey"), value: <Kbd keys={[key]} /> }]} />
			<Button onClick={() => (stopListening.current ?? listen)()} onBlur={() => stopListening.current?.()}>
				{listening ? t("settings:voice.pressKey") : t("settings:voice.changeKey")}
			</Button>
		</div>
	);
}

export function VoiceInputPanel(): VNode {
	const [sensitivity, setSensitivity] = useState(getVadSensitivity());
	return (
		<>
			<Section title={t("settings:voice.ptt")} hint={t("settings:voice.pttIntro")}>
				<PttKeyPicker />
			</Section>
			<Section title={t("settings:voice.vad")} hint={t("settings:voice.vadIntro")}>
				<SliderField
					className="max-w-xs"
					label={t("settings:voice.sensitivity")}
					hint={t("settings:voice.sensitivityHint")}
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
				<Disclosure label={t("settings:technicalDetails")}>
					<p className="text-body">{t("settings:voice.vadDetails")}</p>
				</Disclosure>
			</Section>
		</>
	);
}
