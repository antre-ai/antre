// ── /model, /effort, /cost and /usage ────────────────────────

import { AUTO_ACCOUNT, findAccount, namesAccount, splitModelCommand } from "../../account-choices";
import { chatAddMsg } from "../../chat-ui";
import { formatList } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { openModelPicker, selectModel, setSessionAccount } from "../../models";
import { EFFORT_VALUES, effortLabel, selectEffort } from "../../reasoning-toggle";
import { withReason } from "../../refusal";
import { accountChoices, choicesFor, providerOfModel } from "../../stores/account-store";
import { modelStore } from "../../stores/model-store";
import { sessionStore } from "../../stores/session-store";
import type { ModelInfo } from "../../types";
import { type CommandPlace, commandPlace } from "./command-place";
import { removeNode } from "./transcript/actions";
import { showUsageCard, type UsageData } from "./UsageCard";

interface ResolvePayload {
	model: { id: string } | null;
	others: string[];
}

/** The account id a typed name stands for: empty for Automatic, null when unknown. */
function accountNamed(provider: string | null, name: string): string | null {
	if (name.toLowerCase() === AUTO_ACCOUNT) return "";
	return choicesFor(provider)?.accounts.find((account) => namesAccount(account, name))?.id ?? null;
}

/** `/model` opens the model picker; `/model <name|alias> [account]` switches to the best match. */
export function runModelCommand(args: string): void {
	if (!args.trim()) {
		openModelPicker();
		return;
	}
	const { model: query, account } = splitModelCommand(args, accountChoices.value);
	if (!query) {
		setSessionAccount(sessionStore.activeSessionKey.value, "");
		chatAddMsg("system", t("chat:modelCommand.automatic"));
		return;
	}
	const place = commandPlace();
	void sendRpc<ResolvePayload>("models.resolve", { query }).then((res) => {
		if (!res.ok) {
			place.say("error", withReason(t("chat:modelSelector.switchModelFailed"), res.error));
			return;
		}
		const model = res.payload?.model ? modelStore.getById(res.payload.model.id) : null;
		if (!model) {
			place.say("error", t("chat:modelCommand.notFound", { query }));
			return;
		}
		if (account !== null) {
			switchModelAndAccount(place, model, account);
			return;
		}
		selectModel(model, undefined, place.key);
		const also = (res.payload?.others ?? []).slice(0, 3);
		place.say(
			"system",
			also.length
				? t("chat:modelCommand.switchedAlso", { model: model.id, others: formatList(also) })
				: t("chat:modelCommand.switched", { model: model.id }),
		);
	});
}

function switchModelAndAccount(place: CommandPlace, model: ModelInfo, account: string): void {
	const provider = providerOfModel(model.id);
	const accountId = accountNamed(provider, account);
	if (accountId === null) {
		place.say("error", t("chat:modelCommand.accountNotFound", { account, provider: provider ?? model.id }));
		return;
	}
	selectModel(model, accountId, place.key);
	const name = findAccount(choicesFor(provider), accountId)?.label ?? t("providers:accounts.automatic");
	place.say("system", t("chat:modelCommand.switchedAccount", { model: model.id, account: name }));
}

/** `/effort` shows the reasoning effort; `/effort <level>` sets it (`off` clears it). */
export function runEffortCommand(args: string): void {
	const wanted = args.trim().toLowerCase();
	if (!modelStore.supportsReasoning.value) {
		chatAddMsg("error", t("chat:effortCommand.unsupported"));
		return;
	}
	if (!wanted) {
		chatAddMsg("system", t("chat:effortCommand.current", { effort: effortLabel(modelStore.reasoningEffort.value) }));
		return;
	}
	const effort = wanted === "off" || wanted === "none" ? "" : wanted;
	if (!EFFORT_VALUES.includes(effort)) {
		chatAddMsg(
			"error",
			t("chat:effortCommand.invalid", { levels: formatList(["off", ...EFFORT_VALUES.filter(Boolean)]) }),
		);
		return;
	}
	selectEffort(effort);
	chatAddMsg("system", t("chat:effortCommand.set", { effort: effortLabel(effort) }));
}

/** `/cost` and `/usage`: the session's tokens and cost, and provider limits. */
export function runUsageCommand(): void {
	const place = commandPlace();
	const placeholder = chatAddMsg("busy", t("chat:usage.loading"));
	void sendRpc<UsageData>("usage.cost", { sessionKey: place.key }).then((res) => {
		removeNode(placeholder);
		if (!place.isOpen()) return;
		if (!(res.ok && res.payload)) {
			chatAddMsg("error", withReason(t("chat:usage.failed"), res.error));
			return;
		}
		showUsageCard(res.payload);
	});
}
