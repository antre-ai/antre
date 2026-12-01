// ── /model, /effort, /cost and /usage ────────────────────────

import { chatAddMsg } from "../../chat-ui";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { openModelDropdown, selectModel } from "../../models";
import { EFFORT_VALUES, effortLabel, selectEffort } from "../../reasoning-toggle";
import { modelStore } from "../../stores/model-store";
import { sessionStore } from "../../stores/session-store";
import { removeNode } from "./transcript/actions";
import { showUsageCard, type UsageData } from "./usage-card";

interface ResolvePayload {
	model: { id: string } | null;
	others: string[];
}

/** `/model` opens the model picker; `/model <name|alias>` switches to the best match. */
export function runModelCommand(args: string): void {
	const query = args.trim();
	if (!query) {
		openModelDropdown();
		return;
	}
	void sendRpc<ResolvePayload>("models.resolve", { query }).then((res) => {
		if (!res?.ok) {
			chatAddMsg("error", res?.error?.message || t("chat:modelCommand.notFound", { query }));
			return;
		}
		const model = res.payload?.model ? modelStore.getById(res.payload.model.id) : null;
		if (!model) {
			chatAddMsg("error", t("chat:modelCommand.notFound", { query }));
			return;
		}
		selectModel(model);
		const also = (res.payload?.others ?? []).slice(0, 3);
		chatAddMsg(
			"system",
			also.length
				? t("chat:modelCommand.switchedAlso", { model: model.id, others: also.join(", ") })
				: t("chat:modelCommand.switched", { model: model.id }),
		);
	});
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
		chatAddMsg("error", t("chat:effortCommand.invalid", { levels: EFFORT_VALUES.filter(Boolean).join(", ") }));
		return;
	}
	selectEffort(effort);
	chatAddMsg("system", t("chat:effortCommand.set", { effort: effortLabel(effort) }));
}

/** `/cost` and `/usage`: the session's tokens and cost, and provider limits. */
export function runUsageCommand(): void {
	const placeholder = chatAddMsg("system", t("chat:usage.loading"));
	const sessionKey = sessionStore.activeSessionKey.value;
	void sendRpc<UsageData>("usage.cost", { sessionKey }).then((res) => {
		removeNode(placeholder);
		if (!(res?.ok && res.payload)) {
			chatAddMsg("error", res?.error?.message || t("chat:usage.failed"));
			return;
		}
		showUsageCard(res.payload);
	});
}
