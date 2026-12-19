// ── Signed registry ──────────────────────────────────────────
//
// Browses the signed registry index and installs or updates mods from it.
// The gateway verifies the index signature, the archive hash and the
// publisher's signature before anything is written; a refusal shows here.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { RowFailure } from "../../../components/RowFailure";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { EmptyState, Loading } from "../../../components/ui/States";
import { formatDate } from "../../../format";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import type { ModInfo } from "../../../mods/types";

interface RegistryEntry {
	id: string;
	name: string;
	description: string;
	tier: "verified" | "registry";
	latest: { version: string; sdk: string };
	signer: { sigstore?: { repository: string; workflow: string } | null; minisign?: boolean };
}

interface RegistryListing {
	index: { url: string; serial: number; expires: string; stale: boolean };
	mods: RegistryEntry[];
}

interface UpdateEntry {
	id: string;
	installed: string;
	available: string;
}

interface RegistryPanelProps {
	installed: ModInfo[];
	onInstalled: (id: string) => void;
}

export function RegistryPanel({ installed, onInstalled }: RegistryPanelProps): VNode {
	const [listing, setListing] = useState<RegistryListing | null>(null);
	const [updates, setUpdates] = useState<UpdateEntry[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	/** The mod being installed or updated. */
	const [working, setWorking] = useState<string | null>(null);
	const [failure, setFailure] = useState<{ id: string; text: string } | null>(null);
	const busy = loading || working !== null;

	const load = async () => {
		setLoading(true);
		setFailure(null);
		const [list, check] = await Promise.all([
			sendRpc<RegistryListing>("mods.registry.list", {}, 60_000),
			sendRpc<{ updates: UpdateEntry[] }>("mods.updates.check", {}, 60_000),
		]);
		setLoading(false);
		if (list.ok && list.payload) {
			setListing(list.payload);
			setError(null);
		} else {
			setError(list.error?.serverMessage ?? list.error?.message ?? "");
		}
		setUpdates(check.ok && check.payload ? check.payload.updates : []);
	};

	const install = async (method: "mods.registry.install" | "mods.update", id: string) => {
		setWorking(id);
		setFailure(null);
		const res = await sendRpc<{ id: string }>(method, { id }, 120_000);
		setWorking(null);
		if (res.ok) {
			setUpdates(updates.filter((entry) => entry.id !== id));
			onInstalled(id);
		} else {
			setFailure({ id, text: res.error?.serverMessage ?? res.error?.message ?? method });
		}
	};

	const failureOf = (id: string) => (failure?.id === id ? <RowFailure lines={[failure.text]} /> : null);
	const staleReason = listing?.index.stale ? t("mods:registry.staleBlocks") : undefined;
	const installedIds = new Set(installed.map((mod) => mod.id));

	return (
		<Section
			title={t("mods:registry.title")}
			hint={t("mods:registry.hint")}
			actions={
				<Button size="sm" busy={loading} disabled={working !== null} onClick={() => void load()}>
					{listing ? t("mods:registry.refresh") : t("mods:registry.browse")}
				</Button>
			}
		>
			{error === null ? null : (
				<Notice
					tone="error"
					title={t("mods:registry.failed")}
					details={error}
					actions={
						<Button size="sm" busy={loading} disabled={working !== null} onClick={() => void load()}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{t("mods:registry.failedText")}
				</Notice>
			)}
			{listing?.index.stale ? (
				<Notice tone="warn" live="alert">
					{t("mods:registry.stale", { expires: formatDate(listing.index.expires) })}
				</Notice>
			) : null}
			{updates.length ? (
				<List label={t("mods:registry.update")}>
					{updates.map((update) => (
						<ListRow
							key={update.id}
							data-mod-id={update.id}
							title={t("mods:registry.updateAvailable", { ...update })}
							error={failureOf(update.id)}
							actions={
								<Button
									size="sm"
									variant="primary"
									busy={working === update.id}
									disabled={busy && working !== update.id}
									disabledReason={staleReason}
									onClick={() => void install("mods.update", update.id)}
								>
									{t("mods:registry.update")}
								</Button>
							}
						/>
					))}
				</List>
			) : null}
			{loading && !listing ? <Loading /> : null}
			{listing?.mods.length === 0 ? <EmptyState compact title={t("mods:registry.empty")} /> : null}
			{listing?.mods.length ? (
				<List label={t("mods:registry.title")}>
					{listing.mods.map((entry) => (
						<ListRow
							key={entry.id}
							data-mod-id={entry.id}
							title={entry.name}
							badges={
								<>
									<Badge outline>{t(`mods:trust.${entry.tier}`)}</Badge>
									{installedIds.has(entry.id) ? <Badge tone="ok">{t("mods:registry.installed")}</Badge> : null}
								</>
							}
							meta={
								<>
									<div className="font-code">
										{entry.id} {entry.latest.version}
									</div>
									{entry.description ? <div>{entry.description}</div> : null}
									<div>
										{entry.signer.sigstore
											? t("mods:registry.sigstore", { repository: entry.signer.sigstore.repository })
											: t("mods:registry.minisign")}
									</div>
								</>
							}
							error={installedIds.has(entry.id) ? null : failureOf(entry.id)}
							actions={
								installedIds.has(entry.id) ? null : (
									<Button
										size="sm"
										busy={working === entry.id}
										disabled={busy && working !== entry.id}
										disabledReason={staleReason}
										onClick={() => void install("mods.registry.install", entry.id)}
									>
										{t("mods:install")}
									</Button>
								)
							}
						/>
					))}
				</List>
			) : null}
		</Section>
	);
}
