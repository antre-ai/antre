// The commands that run without asking (Settings › Authentication).
//
// Entries of `tools.exec.allowlist` in antre.toml, including the ones added
// with "Always allow" on a command approval. Revoking one removes it from
// the file too.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { List, ListRow } from "../../../components/ui/List";
import { Section } from "../../../components/ui/Page";
import { EmptyState, Loading } from "../../../components/ui/States";
import { confirmAction } from "../../../confirm";
import { sendRpc } from "../../../helpers";
import { useTranslation } from "../../../i18n";
import { NotLoaded, Refused } from "../FailureNotice";
import { focusRow } from "../focus-row";
import type { Failure } from "../refusal";

interface AllowlistPayload {
	entries?: string[];
}

export function ExecAllowlist(): VNode {
	const { t } = useTranslation("settings");
	const [entries, setEntries] = useState<string[] | null>(null);
	const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
	const [refused, setRefused] = useState<{ entry: string; failure: Failure } | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	async function load(): Promise<void> {
		const res = await sendRpc<AllowlistPayload>("exec.allowlist.list", {});
		if (!res?.ok) {
			setLoadFailure({
				title: t("security.execAllowlistLoadFailed"),
				reason: res?.error?.serverMessage || res?.error?.message,
			});
			return;
		}
		setLoadFailure(null);
		setEntries(res.payload?.entries ?? []);
	}

	useEffect(() => {
		void load();
	}, []);

	async function revoke(entry: string, row: Element | null): Promise<void> {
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
			const failure = {
				title: t("security.execAllowlistRevokeFailed"),
				reason: res?.error?.serverMessage || res?.error?.message,
			};
			setRefused({ entry, failure });
			return;
		}
		await focusRow(row, () => {
			setEntries((current) => current?.filter((other) => other !== entry) ?? null);
			return load();
		});
	}

	return (
		<Section
			title={t("security.execAllowlist")}
			hint={t("security.execAllowlistDescription")}
			data-testid="exec-allowlist"
		>
			{entries === null && !loadFailure ? <Loading /> : null}
			{entries?.length === 0 && !loadFailure ? <EmptyState compact title={t("security.execAllowlistEmpty")} /> : null}
			{entries?.length ? (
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
									onClick={(event) => void revoke(entry, event.currentTarget.closest("li"))}
								>
									{t("security.revoke")}
								</Button>
							}
						>
							{refused?.entry === entry ? <Refused failure={refused.failure} /> : null}
						</ListRow>
					))}
				</List>
			) : null}
			<NotLoaded failure={loadFailure} onRetry={() => void load()} />
		</Section>
	);
}
