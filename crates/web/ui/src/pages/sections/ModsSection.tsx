// ── Mods section (placeholder until the mods runtime lands) ───

import type { VNode } from "preact";
import { SectionHeading } from "../../components/forms";
import { t } from "../../i18n";

interface ModKind {
	id: string;
	title: string;
	description: string;
}

function modKinds(): ModKind[] {
	return [
		{ id: "theme", title: t("settings:mods.themes"), description: t("settings:mods.themesHint") },
		{ id: "pane", title: t("settings:mods.panes"), description: t("settings:mods.panesHint") },
		{ id: "renderer", title: t("settings:mods.renderers"), description: t("settings:mods.renderersHint") },
		{ id: "command", title: t("settings:mods.commands"), description: t("settings:mods.commandsHint") },
		{ id: "hook", title: t("settings:nav.items.hooks"), description: t("settings:mods.hooksHint") },
	];
}

export function ModsSection(): VNode {
	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading
				title={t("settings:nav.items.mods")}
				subtitle="Change how the app looks and behaves. Each mod declares what it can touch and runs in an isolated frame."
			/>
			<div className="mods-placeholder an-card an-card__pad flex flex-col gap-3 max-w-[720px]">
				<div className="flex items-center gap-2">
					<span className="icon icon-lg icon-puzzle text-ink-muted" aria-hidden="true" />
					<span className="font-display text-heading text-ink-strong">{t("settings:mods.none")}</span>
					<span className="an-badge an-badge--info">{t("settings:mods.comingSoon")}</span>
				</div>
				<p className="text-small text-ink-muted m-0">{t("settings:mods.notAvailable")}</p>
			</div>
			<ul className="mods-kinds grid gap-3 max-w-[720px] list-none p-0 m-0">
				{modKinds().map((kind) => (
					<li key={kind.id} className="an-choice is-disabled" data-mod-kind={kind.id}>
						<span className="an-choice__title">{kind.title}</span>
						<span className="an-choice__meta">{kind.description}</span>
					</li>
				))}
			</ul>
		</div>
	);
}
