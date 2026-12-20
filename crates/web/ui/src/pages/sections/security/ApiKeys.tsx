// API keys (Settings › Authentication): the keys of scripts and tools that connect over the WebSocket protocol.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Card } from "../../../components/ui/Card";
import { Checkbox } from "../../../components/ui/Checkbox";
import { Disclosure } from "../../../components/ui/Disclosure";
import { RetryNotice, RowFailure } from "../../../components/ui/Failures";
import { Fieldset } from "../../../components/ui/Field";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { FormMessage } from "../../../components/ui/Notice";
import { Section } from "../../../components/ui/Page";
import { SecretShownOnce } from "../../../components/ui/SecretShownOnce";
import { EmptyState, Loading } from "../../../components/ui/States";
import { tipAttributes } from "../../../components/ui/Tooltip";
import { confirmAction } from "../../../confirm";
import { useTranslation } from "../../../i18n";
import { fetchOrThrow, reasonOf, withReason } from "../../../refusal";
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
	const [loadError, setLoadError] = useState<string | null>(null);
	/** The key being revoked, or the form. */
	const [busy, setBusy] = useState<number | "form" | null>(null);
	/** What was refused, and which of them says so. */
	const [refused, setRefused] = useState<{ at: number | "form"; failed: string; reason: string } | null>(null);
	const refusedForm = refused?.at === "form" ? refused : null;
	const readings = useRef(0);
	const [label, setLabel] = useState("");
	const [fullAccess, setFullAccess] = useState(true);
	const [scopes, setScopes] = useState<Scope[]>([]);

	async function load(): Promise<void> {
		const reading = ++readings.current;
		try {
			const read = await fetchKeys();
			if (reading !== readings.current) return;
			setKeys(read);
			setLoadError(null);
		} catch (error) {
			if (reading === readings.current) setLoadError(reasonOf(error));
		}
	}

	useEffect(() => {
		void load();
	}, []);

	/** Runs one change. What fails after it, such as the reading of the list, is not its refusal. */
	async function change(at: number | "form", failed: string, request: () => Promise<void>): Promise<boolean> {
		setRefused(null);
		setBusy(at);
		try {
			await request();
			return true;
		} catch (error) {
			setRefused({ at, failed, reason: reasonOf(error) });
			return false;
		} finally {
			setBusy((current) => (current === at ? null : current));
		}
	}

	async function create(event: Event): Promise<void> {
		event.preventDefault();
		if (missing || busy !== null) return;
		setCreated(null);
		const chosen = SCOPES.map((scope) => scope.id).filter((scope) => scopes.includes(scope));
		const done = await change("form", t("security.apiKeyCreateFailed"), async () => {
			const response = await fetchOrThrow("/api/auth/api-keys", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ label: label.trim(), scopes: fullAccess ? null : chosen }),
			});
			setCreated(await response.json());
		});
		if (!done) return;
		setLabel("");
		setFullAccess(true);
		setScopes([]);
		await load();
	}

	async function revoke(key: ApiKeyEntry): Promise<void> {
		const answer = await confirmAction({
			title: t("security.apiKeyRevokeConfirm", { name: key.label }),
			text: t("security.apiKeyRevokeConfirmText"),
			confirmLabel: t("security.apiKeyRevokeAction"),
			tone: "danger",
		});
		if (!answer) return;
		const done = await change(key.id, t("security.apiKeyRevokeFailed", { name: key.label }), async () => {
			await fetchOrThrow(`/api/auth/api-keys/${key.id}`, { method: "DELETE" });
		});
		if (!done) return;
		setCreated((shown) => (shown?.id === key.id ? null : shown));
		setKeys((current) => current?.filter((other) => other.id !== key.id) ?? null);
		await load();
	}

	const missing = label.trim()
		? fullAccess || scopes.length > 0
			? undefined
			: t("security.apiKeyNeedsScope")
		: t("security.apiKeyNeedsLabel");

	const loadNotice = loadError ? (
		<RetryNotice title={t("security.apiKeysLoadFailed")} onRetry={() => void load()}>
			{loadError}
		</RetryNotice>
	) : null;

	return (
		<Section title={t("security.apiKeys")} hint={t("security.apiKeysHint")}>
			{keys === null ? (
				(loadNotice ?? <Loading />)
			) : (
				<>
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
										key.scopes?.includes("operator.admin") ? (
											<Badge size="sm">{t("security.fullAccess")}</Badge>
										) : key.scopes ? (
											key.scopes.map((scope) => <ScopeBadge key={scope} scope={scope} />)
										) : (
											<Badge
												{...tipAttributes(t("security.noAccessHint"), t("security.noAccess"))}
												size="sm"
												tone="warn"
											>
												{t("security.noAccess")}
											</Badge>
										)
									}
									nameActions
									actions={
										<Button variant="danger" size="sm" busy={busy === key.id} onClick={() => void revoke(key)}>
											{t("security.revoke")}
										</Button>
									}
									error={
										refused?.at === key.id ? (
											<RowFailure>{withReason(refused.failed, refused.reason)}</RowFailure>
										) : null
									}
								/>
							))}
						</List>
					) : loadNotice ? null : (
						<EmptyState compact title={t("security.noApiKeys")} />
					)}
					{loadNotice}
					{created ? (
						<SecretShownOnce
							title={t("security.apiKeyCopyWarning")}
							label={t("security.newApiKey")}
							secret={created.key}
							onClose={() => setCreated(null)}
							data-testid="new-api-key"
						/>
					) : null}
					<form onSubmit={(event) => void create(event)}>
						<Card
							title={t("security.newApiKey")}
							footer={
								<>
									<FormMessage error={refusedForm?.failed} reason={refusedForm?.reason} />
									<Button type="submit" variant="primary" busy={busy === "form"} disabledReason={missing}>
										{t("security.generateKey")}
									</Button>
								</>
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
			<Disclosure label={t("technicalDetails")}>
				<p className="text-body">
					<ProtocolText text={t("security.apiKeysProtocolDescription")} />
				</p>
			</Disclosure>
		</Section>
	);
}
