// ── What a reply was made with ──────────────────────────────

import type { ComponentChildren } from "preact";
import { Icon } from "../../../components/ui/Icon";
import { tipAttributes } from "../../../components/ui/Tooltip";
import { formatAssistantTokenUsage, formatTokenSpeed } from "../../../helpers";
import { t } from "../../../i18n";
import { voiceProviderText } from "../../../message-voice";
import { providerWithAccount } from "../../../stores/account-store";
import { getById } from "../../../stores/model-store";
import type { AssistantUsage, TurnFooter } from "./model";

/** The name of the model as the picker gives it, else its id without its provider. */
function modelName({ model, provider }: AssistantUsage): string {
	const known = getById(model) ?? getById(`${provider}::${model}`);
	return known?.displayName || model.split("::").at(-1) || model;
}

interface UsageFooterProps extends TurnFooter {
	ttsProvider?: string;
	interrupted?: boolean;
	showTime: boolean;
}

/** The facts in small print under a reply. Each wraps whole; the dots between them are drawn by the style. */
export function UsageFooter({ usage, replyMedium, createdAt, ttsProvider, interrupted, showTime }: UsageFooterProps) {
	const speed = usage ? formatTokenSpeed(usage.outputTokens, usage.durationMs) : null;
	const facts: ComponentChildren[] = [];
	if (interrupted) {
		facts.push(
			<span key="interrupted" className="msg-fact-icon">
				<Icon name="stop" size="sm" />
				{t("chat:interrupted")}
			</span>,
		);
	}
	if (replyMedium === "voice") {
		facts.push(
			<span key="voice" className="msg-fact-icon">
				<Icon name="waveform" size="sm" />
				{t("chat:msgVoice.spoken")}
			</span>,
		);
	}
	if (usage?.model) {
		facts.push(
			<span key="model" {...tipAttributes(usage.model, modelName(usage))}>
				{modelName(usage)}
			</span>,
		);
		if (usage.provider) {
			const account = { id: usage.accountId, label: usage.accountLabel };
			facts.push(<span key="provider">{providerWithAccount(usage.provider, account)}</span>);
		}
		if (usage.inputTokens || usage.outputTokens) {
			facts.push(
				<span key="tokens">
					{formatAssistantTokenUsage(usage.inputTokens, usage.outputTokens, usage.cacheReadTokens)}
				</span>,
			);
		}
	}
	if (speed) facts.push(<span key="speed">{speed}</span>);
	if (ttsProvider) {
		facts.push(
			<span key="read-by" data-testid="voice-provider">
				{voiceProviderText(ttsProvider)}
			</span>,
		);
	}
	if (showTime && createdAt) {
		facts.push(
			<time key="time" data-epoch-ms={String(createdAt)}>
				{new Date(createdAt).toISOString()}
			</time>,
		);
	}
	return facts.length > 0 ? <div className="msg-model-footer">{facts}</div> : null;
}
