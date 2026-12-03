// ── Mod status items ─────────────────────────────────────────
//
// Status items of running mods, drawn as header chips. A static item shows
// its declared text and runs its command on click; a dynamic item shows the
// view its mod renders for `status.<id>`.

import type { VNode } from "preact";
import { ModSurface } from "./ModSurface";
import { modUi, runCommandWithEffects } from "./store";
import type { ModUi, StatusDecl } from "./types";

function StaticItem({ mod, item }: { mod: ModUi; item: StatusDecl }): VNode {
	const label = item.text;
	const title = `${mod.name}${item.tooltip ? ` — ${item.tooltip}` : ""}`;
	const command = item.command;
	if (!command) {
		return (
			<span className="header-chip mod-status-item" title={title} data-mod-id={mod.id}>
				<span className="an-i an-i-puzzle an-i--sm" aria-hidden="true" />
				<span className="header-chip__label truncate">{label}</span>
			</span>
		);
	}
	return (
		<button
			type="button"
			className="header-chip mod-status-item"
			title={title}
			data-mod-id={mod.id}
			onClick={() => void runCommandWithEffects(mod.id, command)}
		>
			<span className="an-i an-i-puzzle an-i--sm" aria-hidden="true" />
			<span className="header-chip__label truncate">{label}</span>
		</button>
	);
}

export function ModStatusStrip(): VNode | null {
	const items = modUi.value
		.flatMap((mod) => mod.status.map((item) => ({ mod, item })))
		.sort((left, right) => right.item.priority - left.item.priority || left.item.id.localeCompare(right.item.id));
	if (items.length === 0) return null;
	return (
		<div className="mod-status-strip flex items-center gap-1.5">
			{items.map(({ mod, item }) =>
				item.dynamic ? (
					<span
						key={`${mod.id}/${item.id}`}
						className="header-chip mod-status-item"
						title={mod.name}
						data-mod-id={mod.id}
					>
						<ModSurface modId={mod.id} modName={mod.name} surface={`status.${item.id}`} inline />
					</span>
				) : (
					<StaticItem key={`${mod.id}/${item.id}`} mod={mod} item={item} />
				),
			)}
		</div>
	);
}
