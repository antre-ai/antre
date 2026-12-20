// ── Element context chips in the composer ───────────────────

import { Chip } from "../../../components/ui/Chip";
import { useTranslation } from "../../../i18n";
import { keepFocusAfter } from "../keep-focus-after";
import { elementName } from "./element-name";
import { elementLabel } from "./prompts";
import { elementContexts, removeElementContext } from "./store";

export function ElementChips() {
	const { t } = useTranslation("canvas");
	const contexts = elementContexts.value;
	if (contexts.length === 0) return null;
	return (
		<ul className="composer-attachments" aria-label={t("elementContexts")}>
			{contexts.map((context) => {
				const label = elementName(context.element);
				return (
					<li key={context.id}>
						<Chip
							icon="frame"
							title={`${context.designTitle} · ${elementLabel(context.element)}\n${context.element.text}`}
							removeLabel={t("removeElement", { element: label })}
							onRemove={() => void keepFocusAfter(() => removeElementContext(context.id))}
						>
							{label}
						</Chip>
					</li>
				);
			})}
		</ul>
	);
}
