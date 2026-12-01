// ── /model ───────────────────────────────────────────────────

import { chatAddMsg } from "../../chat-ui";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { openModelDropdown, selectModel } from "../../models";
import { modelStore } from "../../stores/model-store";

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
