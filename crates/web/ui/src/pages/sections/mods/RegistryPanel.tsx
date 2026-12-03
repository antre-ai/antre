// ── Signed registry ──────────────────────────────────────────
//
// Browses the signed registry index and installs or updates mods from it.
// The gateway verifies the index signature, the archive hash and the
// publisher's signature before anything is written; a refusal shows here.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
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
	onInstalled: (id: string | null, error?: string) => void;
}

export function RegistryPanel({ installed, onInstalled }: RegistryPanelProps): VNode {
	const [listing, setListing] = useState<RegistryListing | null>(null);
	const [updates, setUpdates] = useState<UpdateEntry[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const load = async () => {
		setBusy(true);
		const [list, check] = await Promise.all([
			sendRpc<RegistryListing>("mods.registry.list", {}, 60_000),
			sendRpc<{ updates: UpdateEntry[] }>("mods.updates.check", {}, 60_000),
		]);
		setBusy(false);
		if (list.ok && list.payload) {
			setListing(list.payload);
			setError(null);
		} else {
			setError(list.error?.serverMessage ?? list.error?.message ?? "");
		}
		setUpdates(check.ok && check.payload ? check.payload.updates : []);
	};

	const install = async (method: "mods.registry.install" | "mods.update", id: string) => {
		setBusy(true);
		const res = await sendRpc<{ id: string }>(method, { id }, 120_000);
		setBusy(false);
		if (res.ok) {
			setUpdates(updates.filter((entry) => entry.id !== id));
			onInstalled(id);
		} else {
			onInstalled(null, res.error?.serverMessage ?? res.error?.message);
		}
	};

	const installedIds = new Set(installed.map((mod) => mod.id));

	return (
		<section
			className="mods-registry an-card an-card__pad flex flex-col gap-2 max-w-[720px]"
			aria-label={t("mods:registry.title")}
		>
			<div className="flex items-center gap-2">
				<span className="font-display text-ink-strong flex-1">{t("mods:registry.title")}</span>
				<button type="button" className="an-btn an-btn--sm" disabled={busy} onClick={() => void load()}>
					{listing ? t("mods:registry.refresh") : t("mods:registry.browse")}
				</button>
			</div>
			<span className="text-xs text-[var(--muted)]">{t("mods:registry.hint")}</span>
			{error ? (
				<span role="alert" className="text-xs text-[var(--error)]">
					{error}
				</span>
			) : null}
			{listing?.index.stale ? (
				<span role="alert" className="text-xs text-[var(--error)]">
					{t("mods:registry.stale", { expires: listing.index.expires })}
				</span>
			) : null}
			{updates.map((update) => (
				<div key={update.id} className="mods-update flex items-center gap-2 text-sm" data-mod-id={update.id}>
					<span className="flex-1">{t("mods:registry.updateAvailable", { ...update })}</span>
					<button
						type="button"
						className="an-btn an-btn--sm an-btn--primary"
						disabled={busy}
						onClick={() => void install("mods.update", update.id)}
					>
						{t("mods:registry.update")}
					</button>
				</div>
			))}
			{listing ? (
				<ul className="flex flex-col gap-2 list-none p-0 m-0">
					{listing.mods.length === 0 ? (
						<li className="text-sm text-[var(--muted)]">{t("mods:registry.empty")}</li>
					) : null}
					{listing.mods.map((entry) => (
						<li key={entry.id} className="mods-registry-entry flex items-start gap-2" data-mod-id={entry.id}>
							<div className="flex flex-col gap-0.5 flex-1 min-w-0">
								<div className="flex items-center gap-2 flex-wrap">
									<span className="text-sm font-medium">{entry.name}</span>
									<span className="an-badge an-badge--outline">{t(`mods:trust.${entry.tier}`)}</span>
									<span className="text-xs text-[var(--muted)] font-mono">
										{entry.id} {entry.latest.version}
									</span>
								</div>
								{entry.description ? <span className="text-xs text-[var(--muted)]">{entry.description}</span> : null}
								<span className="text-xs text-[var(--muted)]">
									{entry.signer.sigstore
										? t("mods:registry.sigstore", { repository: entry.signer.sigstore.repository })
										: t("mods:registry.minisign")}
								</span>
							</div>
							<button
								type="button"
								className="an-btn an-btn--sm"
								disabled={busy || installedIds.has(entry.id)}
								onClick={() => void install("mods.registry.install", entry.id)}
							>
								{installedIds.has(entry.id) ? t("mods:registry.installed") : t("mods:install")}
							</button>
						</li>
					))}
				</ul>
			) : null}
		</section>
	);
}
