// ── A model that cannot use tools says so in the thread ──────

import type { VNode } from "preact";
import { KeyValue } from "../../components/ui/KeyValue";
import { Notice } from "../../components/ui/Notice";
import { useTranslation } from "../../i18n";
import { addThreadCard, ThreadCard } from "./thread-card";

interface NoticedModel {
	id: string;
	displayName?: string;
	provider?: string;
	supportsTools?: boolean;
}

function ModelNotice({ model }: { model: NoticedModel }): VNode {
	const { t } = useTranslation("chat");
	const items = [{ label: t("context.model"), value: model.displayName || model.id }];
	if (model.provider) items.push({ label: t("ctx.row.provider"), value: model.provider });
	return (
		<ThreadCard icon="chat" title={t("modelNotice.title")} data-testid="model-notice">
			<KeyValue items={items} />
			<Notice compact tone="warn">
				{t("modelNotice.toolsDisabled")}
			</Notice>
		</ThreadCard>
	);
}

export function showModelNotice(model: NoticedModel): void {
	if (model.supportsTools === false) addThreadCard(<ModelNotice model={model} />);
}
