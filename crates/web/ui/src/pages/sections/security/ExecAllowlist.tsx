// ── Exec allowlist (Settings → Security) ────────────────────
//
// Entries of `tools.exec.allowlist` in antre.toml, including the ones added
// with "Always allow" on a command approval. Revoking one removes it from
// the file too.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { EmptyState, ListItem, Loading } from "../../../components/forms";
import { sendRpc } from "../../../helpers";
import { useTranslation } from "../../../i18n";

interface AllowlistPayload {
	entries?: string[];
}

export function ExecAllowlist(): VNode {
	const { t } = useTranslation("settings");
	const [entries, setEntries] = useState<string[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	async function load(): Promise<void> {
		const res = await sendRpc<AllowlistPayload>("exec.allowlist.list", {});
		if (!res?.ok) {
			setError(res?.error?.message || t("security.execAllowlistLoadFailed"));
			setEntries([]);
			return;
		}
		setError(null);
		setEntries(res.payload?.entries ?? []);
	}

	useEffect(() => {
		void load();
	}, []);

	async function revoke(entry: string): Promise<void> {
		setBusy(entry);
		const res = await sendRpc("exec.allowlist.remove", { entry });
		setBusy(null);
		if (!res?.ok) {
			setError(res?.error?.message || t("security.execAllowlistRevokeFailed"));
			return;
		}
		await load();
	}

	return (
		<section
			className="max-w-[600px] border-t border-[var(--border)] pt-4"
			aria-labelledby="exec-allowlist-title"
			data-testid="exec-allowlist"
		>
			<h3 id="exec-allowlist-title" className="text-sm font-medium text-[var(--text-strong)] mb-1">
				{t("security.execAllowlist")}
			</h3>
			<p className="text-xs text-[var(--muted)] leading-relaxed mt-0 mb-3">{t("security.execAllowlistDescription")}</p>
			{error ? <div className="text-xs text-[var(--error)] mb-2">{error}</div> : null}
			{entries === null ? (
				<Loading />
			) : entries.length === 0 ? (
				<EmptyState message={t("security.execAllowlistEmpty")} />
			) : (
				<ul className="flex flex-col gap-1.5 list-none m-0 p-0" aria-label={t("security.execAllowlist")}>
					{entries.map((entry) => (
						<li key={entry}>
							<ListItem
								name={<code className="font-mono text-xs break-all">{entry}</code>}
								meta={entry.endsWith("*") ? t("security.execAllowlistPattern") : undefined}
								actions={
									<button
										type="button"
										className="provider-btn provider-btn-danger"
										disabled={busy === entry}
										aria-label={t("security.execAllowlistRevokeEntry", { entry })}
										onClick={() => void revoke(entry)}
									>
										{t("security.revoke")}
									</button>
								}
							/>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}
