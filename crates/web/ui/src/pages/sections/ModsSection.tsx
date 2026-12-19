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
	const [loadError, setLoadError] = useState<string | null>(null);
	const [path, setPath] = useState("");
	const [installing, setInstalling] = useState(false);
	const [installError, setInstallError] = useState<string | null>(null);
	const [reviewId, setReviewId] = useState<string | null>(null);

	const refresh = async () => {
		const result = await listMods();
		if (result.value) setMods(result.value.mods);
		setLoadError(result.error ?? null);
	};

	// The page can mount before the socket connects; list again once it does.
	const online = connected.value;
	useEffect(() => {
		if (online) void refresh();
	}, [online]);
	useEffect(() => onEvent("mods.changed", () => void refresh()), []);

	const install = async () => {
		setInstalling(true);
		setInstallError(null);
		const result = await installMod(path.trim());
		setInstalling(false);
		setInstallError(result.error ?? null);
		if (!result.value) return;
		setPath("");
		setReviewId(result.value.id);
		await refresh();
	};

	const list = useFocusAfterRemoval(mods?.length ?? 0);
	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page>
				<PageHeader title={t("settings:nav.items.mods")} subtitle={t("mods:subtitle")} />
				<Card>
					<form
						className="flex flex-col gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (path.trim()) void install();
						}}
					>
						<TextField
							id="mod-install-path"
							label={t("mods:installPath")}
							hint={t("mods:installPathHint")}
							value={path}
							placeholder="/path/to/mod"
							mono
							error={installError}
							onInput={(next) => {
								setPath(next);
								setInstallError(null);
							}}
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
					onInstalled={(id) => {
						setReviewId(id);
						void refresh();
					}}
				/>
				<Section title={t("mods:installed")}>
					<div ref={list} tabIndex={-1} className="outline-none">
						{loadError ? (
							<Notice
								tone="error"
								title={t("mods:loadFailed")}
								actions={
									<Button size="sm" onClick={() => void refresh()}>
										{t("common:actions.retry")}
									</Button>
								}
							>
								{loadError}
							</Notice>
						) : null}
						{mods === null && !loadError ? <Loading /> : null}
						{mods?.length === 0 ? (
							<EmptyState icon="puzzle" title={t("mods:none")}>
								{t("mods:noneText")}
							</EmptyState>
						) : null}
						{mods?.length ? (
							<List label={t("mods:installed")}>
								{mods.map((mod) => (
									<ModCard
										key={mod.id}
										mod={mod}
										reviewing={mod.id === reviewId}
										onReviewed={() => setReviewId(null)}
										onChanged={() => void refresh()}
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
