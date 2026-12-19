// API keys (Settings → Authentication): the keys of scripts and tools that connect over the WebSocket protocol.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Actions } from "../../../components/ui/Card";
import { Checkbox } from "../../../components/ui/Checkbox";
import { Fieldset } from "../../../components/ui/Field";
import { TextField } from "../../../components/ui/Input";
import { List, ListRow } from "../../../components/ui/List";
import { Section } from "../../../components/ui/Page";
import { EmptyState, Loading } from "../../../components/ui/States";
import { useTranslation } from "../../../i18n";
import { SecretShownOnce } from "../SecretShownOnce";

interface ApiKeyEntry {
	id: string;
	label: string;
	key_prefix?: string;
	created_at?: string;
	scopes?: string[];
}

const SCOPES = [
	{ id: "operator.read", label: "security.scopeOperatorRead", hint: "security.scopeOperatorReadDesc" },
	{ id: "operator.write", label: "security.scopeOperatorWrite", hint: "security.scopeOperatorWriteDesc" },
	{ id: "operator.approvals", label: "security.scopeOperatorApprovals", hint: "security.scopeOperatorApprovalsDesc" },
	{ id: "operator.pairing", label: "security.scopeOperatorPairing", hint: "security.scopeOperatorPairingDesc" },
] as const;

type Scope = (typeof SCOPES)[number]["id"];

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
	const response = await fetch("/api/auth/api-keys");
	const body: { api_keys?: ApiKeyEntry[] } = response.ok ? await response.json() : {};
	return body.api_keys || [];
}

export function ApiKeys(): VNode {
	const { t } = useTranslation("settings");
	const [keys, setKeys] = useState<ApiKeyEntry[] | null>(null);
	const [created, setCreated] = useState<string | null>(null);
	const [label, setLabel] = useState("");
	const [fullAccess, setFullAccess] = useState(true);
	const [scopes, setScopes] = useState<Scope[]>([]);

	useEffect(() => {
		fetchKeys()
			.then(setKeys)
			.catch(() => setKeys([]));
	}, []);

	function create(event: Event): void {
		event.preventDefault();
		if (missing) return;
		setCreated(null);
		const chosen = SCOPES.map((scope) => scope.id).filter((scope) => scopes.includes(scope));
		fetch("/api/auth/api-keys", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ label: label.trim(), scopes: fullAccess ? null : chosen }),
		})
			.then((response) => response.json())
			.then((body: { key?: string }) => {
				setCreated(body.key || null);
				setLabel("");
				setFullAccess(true);
				setScopes([]);
				return fetchKeys().then(setKeys);
			})
			.catch(() => undefined);
	}

	function revoke(id: string): void {
		fetch(`/api/auth/api-keys/${id}`, { method: "DELETE" })
			.then(fetchKeys)
			.then(setKeys)
			.catch(() => undefined);
	}

	const missing = label.trim()
		? fullAccess || scopes.length > 0
			? undefined
			: t("security.apiKeyNeedsScope")
		: t("security.apiKeyNeedsLabel");

	return (
		<Section title={t("security.apiKeys")} hint={<ProtocolText text={t("security.apiKeysProtocolDescription")} />}>
			{keys === null ? (
				<Loading />
			) : (
				<>
					{created ? (
						<SecretShownOnce
							title={t("security.apiKeyCopyWarning")}
							label={t("security.newApiKey")}
							secret={created}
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
											<time dateTime={key.created_at}>{key.created_at}</time>
										</>
									}
									badges={
										key.scopes ? (
											key.scopes.map((scope) => (
												<Badge key={scope} size="sm">
													{scope}
												</Badge>
											))
										) : (
											<Badge size="sm">{t("security.fullAccess")}</Badge>
										)
									}
									actions={
										<Button variant="danger" size="sm" onClick={() => revoke(key.id)}>
											{t("security.revoke")}
										</Button>
									}
								/>
							))}
						</List>
					) : (
						<EmptyState compact title={t("security.noApiKeys")} />
					)}
					<form className="flex flex-col gap-4" onSubmit={create}>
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
										label={t(scope.label)}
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
						<Actions>
							<Button type="submit" variant="primary" disabledReason={missing}>
								{t("security.generateKey")}
							</Button>
						</Actions>
					</form>
				</>
			)}
		</Section>
	);
}
