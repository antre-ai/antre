// ── Mods section ─────────────────────────────────────────────
//
// Installed mods with their status, trust and permissions; capability review
// and grants (interactive sessions only, enforced by the gateway); per-mod
// settings; installs from a folder on the gateway host and from the signed
// registry.

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useFocusAfterRemoval } from "../../components/keep-focus";
import { RetryNotice } from "../../components/RetryNotice";
import { Button } from "../../components/ui/Button";
import { Actions, Card, PageHeader } from "../../components/ui/Card";
import { TextField } from "../../components/ui/Input";
import { List } from "../../components/ui/List";
import { Page, Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { onEvent } from "../../events";
import { t } from "../../i18n";
import type { ModInfo } from "../../mods/types";
import { type JobEnd, useJob } from "../../outcomes";
import { connected } from "../../signals";
import { showToast } from "../../ui";
import { installMod, listMods } from "./mods/api";
import { ModCard } from "./mods/ModCard";
import { RegistryPanel } from "./mods/RegistryPanel";

/** What is typed in the install field. It stays while another page is open. */
const wantedPath = signal("");

export function ModsSection(): VNode {
	const [mods, setMods] = useState<ModInfo[] | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const job = useJob<"install">("mods:install");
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

	const install = async (path: string): Promise<JobEnd> => {
		const { value, error } = await installMod(path);
		// Another path can have been typed since: it stays, and is not the one that failed.
		const isSame = wantedPath.value.trim() === path;
		if (!value) {
			const failure = t("mods:installFailed", { mod: path, error });
			if (isSame) return { failures: [failure] };
			showToast(failure, "error");
			return {};
		}
		if (isSame) wantedPath.value = "";
		setReviewId(value.id);
		await refresh();
		return { news: t("mods:installDone", { mod: value.id }) };
	};

	const list = useFocusAfterRemoval(mods?.length ?? 0);
	const wanted = wantedPath.value.trim();
	return (
		<div className="flex-1 min-h-0 overflow-y-auto">
			<Page>
				<PageHeader title={t("settings:nav.items.mods")} subtitle={t("mods:subtitle")} />
				<Card>
					<form
						className="flex flex-col gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (wanted) void job.run("install", () => install(wanted));
						}}
					>
						<TextField
							id="mod-install-path"
							label={t("mods:installPath")}
							hint={t("mods:installPathHint")}
							value={wantedPath.value}
							placeholder="/path/to/mod"
							mono
							error={job.failures[0]}
							onInput={(next) => {
								wantedPath.value = next;
								job.forget();
							}}
						/>
						<Actions>
							<Button type="submit" variant="primary" busy={!!job.working} disabled={!wanted}>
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
							<RetryNotice title={t("mods:loadFailed")} onRetry={() => void refresh()}>
								{loadError}
							</RetryNotice>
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
