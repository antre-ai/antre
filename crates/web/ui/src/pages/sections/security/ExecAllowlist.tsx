// The commands that run without asking (Settings › Authentication).
//
// Entries of `tools.exec.allowlist` in antre.toml, including the ones added
// with "Always allow" on a command approval. Revoking one removes it from
// the file too.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { RetryNotice, RowFailure } from "../../../components/ui/Failures";
import { List, ListRow } from "../../../components/ui/List";
import { Section } from "../../../components/ui/Page";
import { EmptyState, Loading } from "../../../components/ui/States";
import { confirmAction } from "../../../confirm";
import { sendRpc } from "../../../helpers";
import { useTranslation } from "../../../i18n";
import { reasonOf, withReason } from "../../../refusal";

interface AllowlistPayload {
	entries?: string[];
}

export function ExecAllowlist(): VNode {
	const { t } = useTranslation("settings");
	const [entries, setEntries] = useState<string[] | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [refused, setRefused] = useState<{ entry: string; reason: string } | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	async function load(): Promise<void> {
		const res = await sendRpc<AllowlistPayload>("exec.allowlist.list", {});
		if (!res?.ok) {
			setLoadError(reasonOf(res?.error));
			return;
		}
		setLoadError(null);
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
		setRefused(null);
		setBusy(entry);
		const res = await sendRpc("exec.allowlist.remove", { entry });
		setBusy(null);
		if (!res?.ok) {
			setRefused({ entry, reason: withReason(t("security.execAllowlistRevokeFailed"), res?.error) });
			return;
		}
		setEntries((current) => current?.filter((other) => other !== entry) ?? null);
		await load();
	}

	return (
		<Section
			title={t("security.execAllowlist")}
			hint={t("security.execAllowlistDescription")}
			data-testid="exec-allowlist"
		>
			{entries === null && !loadError ? <Loading /> : null}
			{entries?.length === 0 && !loadError ? <EmptyState compact title={t("security.execAllowlistEmpty")} /> : null}
			{entries?.length ? (
				<List label={t("security.execAllowlist")}>
					{entries.map((entry) => (
						<ListRow
							key={entry}
							title={<code className="font-code break-all">{entry}</code>}
							meta={entry.endsWith("*") ? t("security.execAllowlistPattern") : undefined}
							nameActions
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
							error={refused?.entry === entry ? <RowFailure>{refused.reason}</RowFailure> : null}
						/>
					))}
				</List>
			) : null}
			{loadError ? (
				<RetryNotice title={t("security.execAllowlistLoadFailed")} onRetry={() => void load()}>
					{loadError}
				</RetryNotice>
			) : null}
		</Section>
	);
}
