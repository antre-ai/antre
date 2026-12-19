// ── Mod status items ─────────────────────────────────────────
//
// Status items of running mods, drawn as header chips. A static item shows
// its declared text and runs its command on click; a dynamic item shows the
// view its mod renders for `status.<id>`.

import type { VNode } from "preact";
import { Chip, ChipButton } from "../components/ui/Chip";
import { ModSurface } from "./ModSurface";
import { modUi, runCommandWithEffects } from "./store";
import type { ModUi, StatusDecl } from "./types";

function StaticItem({ mod, item }: { mod: ModUi; item: StatusDecl }): VNode {
	const title = `${mod.name}${item.tooltip ? ` — ${item.tooltip}` : ""}`;
	const command = item.command;
	const common = { icon: "puzzle", className: "mod-status-item", title, "data-mod-id": mod.id } as const;
	if (!command) return <Chip {...common}>{item.text}</Chip>;
	return (
		<ChipButton {...common} onClick={() => void runCommandWithEffects(mod.id, command)}>
			{item.text}
		</ChipButton>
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
					<Chip key={`${mod.id}/${item.id}`} className="mod-status-item" title={mod.name} data-mod-id={mod.id}>
						<ModSurface modId={mod.id} modName={mod.name} surface={`status.${item.id}`} inline />
					</Chip>
				) : (
					<StaticItem key={`${mod.id}/${item.id}`} mod={mod} item={item} />
				),
			)}
		</div>
	);
}
