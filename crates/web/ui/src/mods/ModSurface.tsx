// ── Mod surface ──────────────────────────────────────────────
//
// Mounts one mod surface (`panel.<id>`, `status.<id>`): asks the daemon to
// render it, sends user events back, applies the reaction (new view, effects)
// and shows errors attributed to the mod in place of the view.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { classNames } from "../components/ui/class-names";
import { Notice } from "../components/ui/Notice";
import { Spinner } from "../components/ui/Spinner";
import { Loading } from "../components/ui/States";
import { t } from "../i18n";
import { ModView } from "./ModView";
import {
	applyEffects,
	renderSurface,
	runCommandWithEffects,
	sendUiEvent,
	surfaceEpoch,
	surfaceKey,
	trackSurface,
} from "./store";
import type { UiEventPayload, ViewNode } from "./types";

interface ModSurfaceProps {
	modId: string;
	modName: string;
	surface: string;
	/** Compact rendering for the status strip. */
	inline?: boolean;
}

export function ModSurface({ modId, modName, surface, inline }: ModSurfaceProps): VNode {
	const [view, setView] = useState<ViewNode | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const epoch = surfaceEpoch.value[surfaceKey(modId, surface)] ?? 0;

	useEffect(() => trackSurface(modId, surface), [modId, surface]);

	useEffect(() => {
		let live = true;
		void renderSurface(modId, surface).then((result) => {
			if (!live) return;
			if (result.view) {
				setView(result.view);
				setError(null);
			} else {
				setError(result.error ?? "");
			}
		});
		return () => {
			live = false;
		};
	}, [modId, surface, epoch]);

	const onEvent = async (event: UiEventPayload) => {
		setBusy(true);
		const result = await sendUiEvent(modId, surface, event);
		setBusy(false);
		if (result.reaction) {
			if (result.reaction.view) setView(result.reaction.view);
			setError(null);
			applyEffects(modId, result.reaction.effects);
		} else {
			setError(result.error ?? "");
		}
	};

	const onCommand = (command: string) => void runCommandWithEffects(modId, command);

	if (error !== null) {
		const message = t("mods:view.failed", { mod: modName, error });
		return inline ? (
			<span className="mod-surface-error text-state-error" role="alert" data-mod-id={modId}>
				{message}
			</span>
		) : (
			<Notice tone="error" compact className="mod-surface-error m-3" data-mod-id={modId}>
				{message}
			</Notice>
		);
	}
	if (!view) return inline ? <Spinner /> : <Loading block />;
	return (
		<div
			className={classNames("mod-surface", inline ? "mod-surface--inline" : "min-h-0 flex-1 overflow-y-auto p-3")}
			data-mod-id={modId}
			data-surface={surface}
		>
			<ModView modName={modName} view={view} busy={busy} inline={inline} onEvent={onEvent} onCommand={onCommand} />
		</div>
	);
}
