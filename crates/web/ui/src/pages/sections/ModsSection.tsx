// ── Mods section ─────────────────────────────────────────────
//
// Installed mods with their status, trust and permissions; capability review
// and grants (interactive sessions only, enforced by the gateway); per-mod
// settings; installs from a folder on the gateway host and from the signed
// registry.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../components/ui/Button";
import { Actions, Card, PageHeader } from "../../components/ui/Card";
import { TextField } from "../../components/ui/Input";
import { List } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Page, Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { onEvent } from "../../events";
import { t } from "../../i18n";
import type { ModInfo } from "../../mods/types";
import { connected } from "../../signals";
import { useFocusAfterRemoval } from "../skills/focus-after-removal";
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

	const list = useFocusAfterRemoval(mods?.length ?? 0);
	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page>
				<PageHeader title={t("settings:nav.items.mods")} subtitle={t("mods:subtitle")} />
				{error ? <Notice tone="error">{error}</Notice> : null}
				<Card>
					<form
						className="flex flex-col gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (path.trim()) void install(() => installMod(path.trim()));
						}}
					>
						<TextField
							id="mod-install-path"
							label={t("mods:installPath")}
							hint={t("mods:installPathHint")}
							value={path}
							placeholder="/path/to/mod"
							mono
							onInput={setPath}
						/>
						<Actions>
							<Button type="submit" variant="primary" busy={installing} disabled={!path.trim()}>
								{t("mods:install")}
							</Button>
						</Actions>
					</form>
				</Card>
				<RegistryPanel
					installed={mods ?? []}
					onInstalled={(id, failure) => {
						if (id) setReviewId(id);
						void refresh(failure);
					}}
				/>
				<Section title={t("mods:installed")}>
					<div ref={list} tabIndex={-1} className="outline-none">
						{mods === null && !error ? <Loading /> : null}
						{mods?.length === 0 ? <EmptyState icon="puzzle" title={t("mods:none")} /> : null}
						{mods?.length ? (
							<List label={t("mods:installed")}>
								{mods.map((mod) => (
									<ModCard
										key={`${mod.id}:${mod.contentHash}:${mod.consent.state}`}
										mod={mod}
										reviewing={mod.id === reviewId}
										onChanged={(failure) => void refresh(failure)}
									/>
								))}
							</List>
						) : null}
					</div>
				</Section>
			</Page>
		</div>
	);
}
