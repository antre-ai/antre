import type { ComponentChildren, VNode } from "preact";
import { RichText } from "../../../components/RichText";
import { Badge } from "../../../components/ui/Badge";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Notice } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { Loading } from "../../../components/ui/States";
import { Steps } from "../../../components/ui/Steps";
import { formatBytes, formatList } from "../../../format";
import { t } from "../../../i18n";
import { voxtralIssueText } from "../../../voice-provider-text";
import type { VoxtralRequirements } from "./types";

function Text({ text, href }: { text: string; href?: string }): VNode {
	return (
		<p className="m-0 text-small text-ink-muted">
			<RichText
				text={t(text)}
				tags={{
					link: (children, key) => (
						<ExternalLink key={key} href={href ?? ""}>
							{children}
						</ExternalLink>
					),
				}}
			/>
		</p>
	);
}

function Command({ label, text }: { label: string; text: string }): VNode {
	return <CodeBlock wrap label={t(label)} text={text} />;
}

function Configuration({ text, children }: { text: string; children?: ComponentChildren }): VNode {
	return (
		<Section title={t("settings:voiceSetup.configuration")}>
			<Text text="settings:voiceSetup.addTo" />
			<CodeBlock label="antre.toml" text={text} />
			{children}
		</Section>
	);
}

function WhisperCliSetup(): VNode {
	return (
		<>
			<Section title={t("settings:voiceSetup.installation")}>
				<Command label="settings:voiceSetup.installCommand" text="brew install whisper-cpp" />
			</Section>
			<Configuration
				text={`[voice.stt]
provider = "whisper-cli"

[voice.stt.whisper_cli]
model_path = "~/.antre/models/ggml-base.en.bin"`}
			>
				<Text text="settings:voiceSetup.downloadModels" href="https://huggingface.co/ggerganov/whisper.cpp/tree/main" />
			</Configuration>
		</>
	);
}

function SherpaOnnxSetup(): VNode {
	return (
		<>
			<Section title={t("settings:voiceSetup.installation")}>
				<Text text="settings:voiceSetup.sherpaGuide" href="https://k2-fsa.github.io/sherpa/onnx/install.html" />
			</Section>
			<Configuration
				text={`[voice.stt]
provider = "sherpa-onnx"

[voice.stt.sherpa_onnx]
model_dir = "~/.antre/models/sherpa-onnx"`}
			/>
		</>
	);
}

function PiperSetup(): VNode {
	return (
		<>
			<Section title={t("settings:voiceSetup.installation")}>
				<Command label="settings:voiceSetup.installCommand" text="pip install piper-tts" />
				<Text text="settings:voiceSetup.orDownload" href="https://github.com/rhasspy/piper/releases" />
			</Section>
			<Section title={t("settings:voiceSetup.downloadVoice")}>
				<Text text="settings:voiceSetup.browseVoices" href="https://rhasspy.github.io/piper-samples/" />
			</Section>
			<Configuration
				text={`[voice.tts]
provider = "piper"

[voice.tts.piper]
model_path = "~/.antre/models/en_US-lessac-medium.onnx"`}
			/>
		</>
	);
}

function CoquiSetup(): VNode {
	return (
		<>
			<Section title={t("settings:voiceSetup.installation")}>
				<Command label="settings:voiceSetup.installCommand" text="pip install TTS" />
			</Section>
			<Section title={t("settings:voiceSetup.startServer")}>
				<Command
					label="settings:voiceSetup.startCommand"
					text="tts-server --model_name tts_models/en/ljspeech/tacotron2-DDC"
				/>
				<Text text="settings:voiceSetup.orDocker" />
				<Command label="settings:voiceSetup.dockerCommand" text="docker run -p 5002:5002 ghcr.io/coqui-ai/tts" />
			</Section>
			<Configuration
				text={`[voice.tts]
provider = "coqui"

[voice.tts.coqui]
endpoint = "http://localhost:5002"`}
			>
				<Text text="settings:voiceSetup.browseModels" href="https://github.com/coqui-ai/TTS#available-models" />
			</Configuration>
		</>
	);
}

function WhisperLocalSetup(): VNode {
	return (
		<>
			<Text text="settings:voiceSetup.whisperLocalIntro" />
			<Section
				title={
					<span className="inline-flex flex-wrap items-center gap-2">
						faster-whisper-server <Badge tone="ok">{t("settings:voiceSetup.recommended")}</Badge>
					</span>
				}
			>
				<Command
					label="settings:voiceSetup.startCommand"
					text={`pip install faster-whisper-server
faster-whisper-server --model Systran/faster-whisper-large-v3 --port 8080`}
				/>
			</Section>
			<Section title="whisper.cpp server">
				<Command label="settings:voiceSetup.startCommand" text="whisper-server --model ggml-large-v3.bin --port 8080" />
			</Section>
			<Configuration
				text={`[voice.stt]
provider = "whisper-local"

[voice.stt.whisper_local]
endpoint = "http://localhost:8080"`}
			/>
		</>
	);
}

/** What this machine has of what Voxtral needs. */
function VoxtralMachine({ found }: { found: VoxtralRequirements | null }): VNode {
	if (!found) return <Loading label={t("settings:voice.checkingRequirements")} />;
	const { os, arch, python, cuda, compatible } = found;
	const reasons = compatible ? [] : (found.reasons ?? []);
	const facts = [
		`${os}/${arch}`,
		python?.available
			? t("settings:voiceModals.python", { version: python.version })
			: t("settings:voiceModals.noPython"),
		cuda?.available
			? `${cuda.gpu_name || t("settings:voiceModals.nvidiaGpu")} (${formatBytes((cuda.memory_mb || 0) * 1024 * 1024)})`
			: t("settings:voiceModals.noCuda"),
	];
	return (
		<Notice
			tone={compatible ? "ok" : "warn"}
			title={t(compatible ? "settings:voiceSetup.requirementsMet" : "settings:voiceSetup.requirementsNotMet")}
		>
			{t("settings:voiceSetup.detected", { facts: formatList(facts) })}
			{reasons.length > 0 ? (
				<ul className="m-0 mt-1 list-disc pl-4">
					{reasons.map((reason) => (
						<li key={reason}>{voxtralIssueText(reason, found)}</li>
					))}
				</ul>
			) : null}
		</Notice>
	);
}

function VoxtralSetup({ requirements }: { requirements: VoxtralRequirements | null }): VNode {
	return (
		<>
			<VoxtralMachine found={requirements} />
			<Section title={t("settings:voiceSetup.requirements")}>
				<Text text="settings:voiceSetup.voxtralRequirements" />
			</Section>
			<Section title={t("settings:voiceSetup.setup")}>
				<Steps
					steps={[
						<div key="install" className="flex flex-col gap-2">
							{t("settings:voiceSetup.installVllm")}
							<Command label="settings:voiceSetup.installCommand" text={'pip install "vllm[audio]"'} />
						</div>,
						<div key="start" className="flex flex-col gap-2">
							{t("settings:voiceSetup.startServerStep")}
							<Command
								label="settings:voiceSetup.startCommand"
								text={`vllm serve mistralai/Voxtral-Mini-3B-2507 \\
  --tokenizer_mode mistral \\
  --config_format mistral \\
  --load_format mistral`}
							/>
						</div>,
						t("settings:voiceSetup.modelDownloads"),
					]}
				/>
			</Section>
			<Configuration
				text={`[voice.stt]
provider = "voxtral-local"

[voice.stt.voxtral_local]
endpoint = "http://localhost:8000"`}
			/>
			<Section title={t("settings:voiceSetup.languages")}>
				<Text text="settings:voiceSetup.voxtralLanguages" />
			</Section>
		</>
	);
}

interface LocalProviderSetupProps {
	providerId: string;
	/** Null until the server has answered. */
	voxtralReqs: VoxtralRequirements | null;
}

/** How to install a voice provider that runs on this machine. */
export function LocalProviderSetup({ providerId, voxtralReqs }: LocalProviderSetupProps): VNode | null {
	switch (providerId) {
		case "whisper-cli":
			return <WhisperCliSetup />;
		case "whisper-local":
			return <WhisperLocalSetup />;
		case "sherpa-onnx":
			return <SherpaOnnxSetup />;
		case "piper":
			return <PiperSetup />;
		case "coqui":
			return <CoquiSetup />;
		case "voxtral-local":
			return <VoxtralSetup requirements={voxtralReqs} />;
		default:
			return null;
	}
}
