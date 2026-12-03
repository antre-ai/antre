// ── Mods section ─────────────────────────────────────────────
//
// Installed mods with their status, trust and permissions; capability review
// and grants (interactive sessions only, enforced by the gateway); per-mod
// settings; installs from a folder on the gateway host and from the signed
// registry.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { SectionHeading, TextField } from "../../components/forms";
import { onEvent } from "../../events";
import { t } from "../../i18n";
import type { ModInfo } from "../../mods/types";
import { connected } from "../../signals";
import { installMod, listMods } from "./mods/api";
import { ModCard } from "./mods/ModCard";
import { RegistryPanel } from "./mods/RegistryPanel";

export function ModsSection(): VNode {
	const [mods, setMods] = useState<ModInfo[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [path, setPath] = useState("");
	const [installing, setInstalling] = useState(false);
	const [reviewId, setReviewId] = useState<string | null>(null);

	const refresh = async (failure?: string) => {
		const result = await listMods();
		if (result.value) setMods(result.value.mods);
		setError(failure ?? result.error ?? null);
	};

	// The page can mount before the socket connects; list again once it does.
	const online = connected.value;
	useEffect(() => {
		if (online) void refresh();
	}, [online]);
	useEffect(() => onEvent("mods.changed", () => void refresh()), []);

	const install = async (source: () => Promise<{ value?: { id: string }; error?: string }>) => {
		setInstalling(true);
		const result = await source();
		setInstalling(false);
		if (result.value) {
			setReviewId(result.value.id);
			setPath("");
		}
		await refresh(result.error);
	};

	return (
		<div className="mods-section flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:nav.items.mods")} subtitle={t("mods:subtitle")} />
			{error ? (
				<div role="alert" className="mods-error an-banner an-banner--warn text-sm max-w-[720px]">
					{error}
				</div>
			) : null}
			<form
				className="mods-install an-card an-card__pad flex flex-col gap-1 max-w-[720px]"
				onSubmit={(event) => {
					event.preventDefault();
					if (path.trim()) void install(() => installMod(path.trim()));
				}}
			>
				<TextField
					id="mod-install-path"
					label={t("mods:installPath")}
					value={path}
					placeholder="/path/to/mod"
					help={t("mods:installPathHint")}
					monospace
					onInput={setPath}
				/>
				<div>
					<button type="submit" className="an-btn an-btn--sm an-btn--primary" disabled={installing || !path.trim()}>
						{t("mods:install")}
					</button>
				</div>
			</form>
			<RegistryPanel
				installed={mods ?? []}
				onInstalled={(id, failure) => {
					if (id) setReviewId(id);
					void refresh(failure);
				}}
			/>
			{mods === null ? null : mods.length === 0 ? (
				<p className="mods-empty text-sm text-[var(--muted)] m-0">{t("mods:none")}</p>
			) : (
				<ul className="mods-list flex flex-col gap-3 max-w-[720px] list-none p-0 m-0">
					{mods.map((mod) => (
						<ModCard
							key={`${mod.id}:${mod.contentHash}:${mod.consent.state}`}
							mod={mod}
							reviewing={mod.id === reviewId}
							onChanged={(failure) => void refresh(failure)}
						/>
					))}
				</ul>
			)}
		</div>
	);
}
