import type { VNode } from "preact";
import { CodeBlock } from "../../../components/ui/CodeBlock";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";

interface QmdStatusNoticeProps {
	available: boolean;
	version?: string;
}

/** Whether the `qmd` command is there, and how to install it when it is not. */
export function QmdStatusNotice({ available, version }: QmdStatusNoticeProps): VNode {
	if (available) {
		return (
			<Notice tone="ok" title={t("settings:memory.qmdInstalled")}>
				{version}
			</Notice>
		);
	}
	return (
		<Notice tone="error" live="off" title={t("settings:memory.qmdNotInstalled")}>
			<div className="flex flex-col gap-3 pt-1">
				<CodeBlock
					showLabel
					wrap
					label={t("settings:memory.installWith", { tool: "npm" })}
					text="npm install -g @tobilu/qmd"
				/>
				<CodeBlock
					showLabel
					wrap
					label={t("settings:memory.installWith", { tool: "Bun" })}
					text="bun install -g @tobilu/qmd"
				/>
				<CodeBlock showLabel wrap label={t("settings:memory.verifyCli")} text="qmd --version" />
				<ExternalLink href="https://github.com/tobi/qmd">{t("settings:memory.viewDocumentation")}</ExternalLink>
			</div>
		</Notice>
	);
}
