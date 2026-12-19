// API keys (Settings → Authentication): the keys of scripts and tools that connect over the WebSocket protocol.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { Checkbox } from "../../../components/ui/Checkbox";
import { Fieldset } from "../../../components/ui/Field";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { Notice } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { EmptyState, Loading } from "../../../components/ui/States";
import { tipAttributes } from "../../../components/ui/Tooltip";
import { confirmAction } from "../../../confirm";
import { useTranslation } from "../../../i18n";
import { fetchOrThrow } from "../refusal";
import { SecretShownOnce } from "../SecretShownOnce";
import { UtcTime } from "../UtcTime";

interface ApiKeyEntry {
	id: number;
	label: string;
	key_prefix: string;
	created_at: string;
	scopes?: string[];
}

interface CreatedKey {
	id: number;
	key: string;
}

interface Failure {
	title: string;
	reason: string;
}

const SCOPES = [
	{ id: "operator.read", label: "security.scopeOperatorRead", hint: "security.scopeOperatorReadDesc" },
	{ id: "operator.write", label: "security.scopeOperatorWrite", hint: "security.scopeOperatorWriteDesc" },
	{ id: "operator.approvals", label: "security.scopeOperatorApprovals", hint: "security.scopeOperatorApprovalsDesc" },
	{ id: "operator.pairing", label: "security.scopeOperatorPairing", hint: "security.scopeOperatorPairingDesc" },
] as const;

type Scope = (typeof SCOPES)[number]["id"];

/** The name of a permission, with the one the protocol uses on hover. */
function ScopeBadge({ scope }: { scope: string }): VNode {
	const { t } = useTranslation("settings");
	const known = SCOPES.find((other) => other.id === scope);
	const name = known ? t(known.label) : scope;
	return (
		<Badge {...tipAttributes(scope, name)} size="sm">
			{name}
		</Badge>
	);
}

/** The names of the protocol stay as they are written in code, in every language. */
function ProtocolText({ text }: { text: string }): VNode {
	return (
		<>
			{text.split(/(\b(?:api_key|auth|connect)\b)/g).map((part, index) =>
				part === "api_key" || part === "auth" || part === "connect" ? (
					<code key={`${part}-${index}`} className="font-code">
						{part}
					</code>
				) : (
					part
				),
			)}
		</>
	);
}

async function fetchKeys(): Promise<ApiKeyEntry[]> {
	const response = await fetchOrThrow("/api/auth/api-keys");
	const body: { api_keys?: ApiKeyEntry[] } = await response.json();
	return body.api_keys || [];
}

export function ApiKeys(): VNode {
	const { t } = useTranslation("settings");
	const [keys, setKeys] = useState<ApiKeyEntry[] | null>(null);
	const [created, setCreated] = useState<CreatedKey | null>(null);
	const [failure, setFailure] = useState<Failure | null>(null);
	/** The key being revoked, or the form. */
	const [busy, setBusy] = useState<number | "form" | null>(null);
	const [label, setLabel] = useState("");
	const [fullAccess, setFullAccess] = useState(true);
	const [scopes, setScopes] = useState<Scope[]>([]);

	/** Runs one request, then reads the list again. Says what failed, with the reason of the server. */
	async function run(subject: number | "form" | null, failed: string, request?: () => Promise<void>): Promise<void> {
		setFailure(null);
		setBusy(subject);
		try {
			await request?.();
			setKeys(await fetchKeys());
		} catch (error) {
			setFailure({ title: failed, reason: error instanceof Error ? error.message : String(error) });
		}
		setBusy(null);
	}

	useEffect(() => {
		void run(null, t("security.apiKeysLoadFailed"));
	}, []);

	function create(event: Event): void {
		event.preventDefault();
		if (missing || busy !== null) return;
		setCreated(null);
		const chosen = SCOPES.map((scope) => scope.id).filter((scope) => scopes.includes(scope));
		void run("form", t("security.apiKeyCreateFailed"), async () => {
			const response = await fetchOrThrow("/api/auth/api-keys", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ label: label.trim(), scopes: fullAccess ? null : chosen }),
			});
			setCreated(await response.json());
			setLabel("");
			setFullAccess(true);
			setScopes([]);
		});
	}

	async function revoke(key: ApiKeyEntry): Promise<void> {
		const answer = await confirmAction({
			title: t("security.apiKeyRevokeConfirm", { name: key.label }),
			text: t("security.apiKeyRevokeConfirmText"),
			confirmLabel: t("security.apiKeyRevokeAction"),
			tone: "danger",
		});
		if (!answer) return;
		await run(key.id, t("security.apiKeyRevokeFailed", { name: key.label }), async () => {
			await fetchOrThrow(`/api/auth/api-keys/${key.id}`, { method: "DELETE" });
			setCreated((shown) => (shown?.id === key.id ? null : shown));
		});
	}

	const missing = label.trim()
		? fullAccess || scopes.length > 0
			? undefined
			: t("security.apiKeyNeedsScope")
		: t("security.apiKeyNeedsLabel");

	return (
		<Section title={t("security.apiKeys")} hint={<ProtocolText text={t("security.apiKeysProtocolDescription")} />}>
			{failure ? (
				<Notice tone="error" title={failure.title}>
					{failure.reason}
				</Notice>
			) : null}
			{keys === null ? (
				failure ? null : (
					<Loading />
				)
			) : (
				<>
					{created ? (
						<SecretShownOnce
							title={t("security.apiKeyCopyWarning")}
							label={t("security.newApiKey")}
							secret={created.key}
							onClose={() => setCreated(null)}
							data-testid="new-api-key"
						/>
					) : null}
					{keys.length > 0 ? (
						<List label={t("security.apiKeys")}>
							{keys.map((key) => (
								<ListRow
									key={key.id}
									title={key.label}
									meta={
										<>
											<span className="font-code">{key.key_prefix}…</span>
											{" · "}
											<UtcTime value={key.created_at} />
										</>
									}
									badges={
										key.scopes ? (
											key.scopes.map((scope) => <ScopeBadge key={scope} scope={scope} />)
										) : (
											<Badge size="sm">{t("security.fullAccess")}</Badge>
										)
									}
									actions={
										<Button variant="danger" size="sm" busy={busy === key.id} onClick={() => void revoke(key)}>
											{t("security.revoke")}
										</Button>
									}
								/>
							))}
						</List>
					) : (
						<EmptyState compact title={t("security.noApiKeys")} />
					)}
					<form onSubmit={create}>
						<Card
							title={t("security.newApiKey")}
							footer={
								<Button type="submit" variant="primary" busy={busy === "form"} disabledReason={missing}>
									{t("security.generateKey")}
								</Button>
							}
						>
							<TextField
								label={t("security.apiKeyLabel")}
								placeholder={t("security.apiKeyLabelPlaceholder")}
								value={label}
								onInput={setLabel}
							/>
							<Checkbox label={t("security.fullAccessAll")} checked={fullAccess} onChange={setFullAccess} />
							{fullAccess ? null : (
								<Fieldset legend={t("security.selectPermissions")}>
									{SCOPES.map((scope) => (
										<Checkbox
											key={scope.id}
											label={
												<>
													{t(scope.label)} <span className="font-code text-caption text-ink-muted">{scope.id}</span>
												</>
											}
											hint={t(scope.hint)}
											checked={scopes.includes(scope.id)}
											onChange={(checked) =>
												setScopes((current) =>
													checked ? [...current, scope.id] : current.filter((other) => other !== scope.id),
												)
											}
										/>
									))}
								</Fieldset>
							)}
						</Card>
					</form>
				</>
			)}
		</Section>
	);
}
