// ── Exec allowlist (Settings → Security) ────────────────────
//
// Entries of `tools.exec.allowlist` in antre.toml, including the ones added
// with "Always allow" on a command approval. Revoking one removes it from
// the file too.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { EmptyState, Loading } from "../../../components/ui/States";
import { confirmAction } from "../../../confirm";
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
		const answer = await confirmAction({
			title: t("security.execAllowlistRevokeConfirm", { entry }),
			text: t("security.execAllowlistRevokeConfirmText"),
			confirmLabel: t("security.revoke"),
			tone: "danger",
		});
		if (!answer) return;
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
		<Section
			title={t("security.execAllowlist")}
			hint={t("security.execAllowlistDescription")}
			data-testid="exec-allowlist"
		>
			{error ? <Notice tone="error">{error}</Notice> : null}
			{entries === null ? (
				<Loading />
			) : entries.length === 0 ? (
				<EmptyState compact title={t("security.execAllowlistEmpty")} />
			) : (
				<List label={t("security.execAllowlist")}>
					{entries.map((entry) => (
						<ListRow
							key={entry}
							title={<code className="font-code break-all">{entry}</code>}
							meta={entry.endsWith("*") ? t("security.execAllowlistPattern") : undefined}
							actions={
								<Button
									variant="danger"
									size="sm"
									busy={busy === entry}
									aria-label={t("security.execAllowlistRevokeEntry", { entry })}
									onClick={() => void revoke(entry)}
								>
									{t("security.revoke")}
								</Button>
							}
						/>
					))}
				</List>
			)}
		</Section>
	);
}
