// ── Mod surface ──────────────────────────────────────────────
//
// Mounts one mod surface (`panel.<id>`, `status.<id>`): asks the daemon to
// render it, sends user events back, applies the reaction (new view, effects)
// and shows errors attributed to the mod in place of the view.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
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
		return (
			<div className="mod-surface-error text-xs text-[var(--error)]" role="alert" data-mod-id={modId}>
				{t("mods:view.failed", { mod: modName, error })}
			</div>
		);
	}
	if (!view) {
		return inline ? (
			<span className="an-spin" aria-hidden="true" />
		) : (
			<div className="text-xs text-[var(--muted)]">{t("mods:view.loading")}</div>
		);
	}
	return (
		<div
			className={inline ? "mod-surface mod-surface--inline" : "mod-surface p-3"}
			data-mod-id={modId}
			data-surface={surface}
		>
			<ModView modName={modName} view={view} busy={busy} onEvent={onEvent} onCommand={onCommand} />
		</div>
	);
}
