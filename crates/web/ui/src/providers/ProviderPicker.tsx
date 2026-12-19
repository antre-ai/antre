// The first step of the setup: which provider to add.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { List, ListRow } from "../components/ui/List";
import { Notice } from "../components/ui/Notice";
import { Loading } from "../components/ui/States";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { showApiKeyForm } from "./ApiKeyForm";
import { showCustomProviderForm } from "./CustomProviderForm";
import { showLocalModels } from "./LocalModels";
import { localizeProviderNames } from "./names";
import { showOAuthSignIn } from "./OAuthSignIn";
import { refusalText } from "./refusal";
import { showStep } from "./setup";
import type { ProviderInfo } from "./types";

/** What the provider asks for. */
function authText(provider: ProviderInfo): string {
	if (provider.isCustom) return t("providers:modal.custom");
	if (provider.authType === "oauth") return t("providers:badges.oauth");
	if (provider.authType === "local") return t("providers:badges.local");
	return t("providers:badges.apiKey");
}

interface ProviderListProps {
	/** Null while they are being read. */
	providers: Signal<ProviderInfo[] | null>;
	error: Signal<string>;
}

/** A provider that is configured stays in the list: its key can change. */
function ProviderList({ providers, error }: ProviderListProps): VNode {
	const list = providers.value;
	if (error.value) {
		return (
			<Notice
				tone="error"
				title={t("providers:failedToLoadProviders")}
				actions={
					<Button size="sm" icon="refresh" onClick={openProviderModal}>
						{t("common:actions.retry")}
					</Button>
				}
			>
				{error.value}
			</Notice>
		);
	}
	if (!list) return <Loading />;
	return (
		<List label={t("providers:modal.providers")}>
			{list.map((provider) => (
				<ListRow
					key={provider.name}
					title={provider.displayName}
					badges={
						provider.configured ? (
							<Badge size="sm" tone="ok">
								{t("providers:badges.configured")}
							</Badge>
						) : null
					}
					trailing={authText(provider)}
					onSelect={() => showProviderForm(provider)}
					data-testid="provider-choice"
					data-value={provider.name}
				/>
			))}
			<ListRow
				title={t("providers:modal.openaiCompatible")}
				trailing={t("providers:modal.anyEndpoint")}
				onSelect={() => showCustomProviderForm(openProviderModal)}
				data-testid="provider-choice-custom"
			/>
		</List>
	);
}

function sortProviders(providers: ProviderInfo[]): ProviderInfo[] {
	const order = ({ uiOrder }: ProviderInfo): number =>
		Number.isFinite(uiOrder) ? (uiOrder as number) : Number.MAX_SAFE_INTEGER;
	return providers.sort((one, other) => order(one) - order(other) || one.displayName.localeCompare(other.displayName));
}

function showProviderForm(provider: ProviderInfo): void {
	if (provider.authType === "oauth") showOAuthSignIn(provider, openProviderModal);
	else if (provider.authType === "local") showLocalModels(provider, openProviderModal);
	else showApiKeyForm(provider, openProviderModal);
}

/** Open the setup form of one provider, to change its key or sign in again. */
export function openProviderSetup(provider: ProviderInfo): void {
	showProviderForm(provider);
}

/** Open the list of the providers that can be added. */
export function openProviderModal(): void {
	const providers: ProviderListProps["providers"] = signal(null);
	const error = signal("");
	showStep({
		title: () => t("providers:addProvider"),
		content: () => <ProviderList providers={providers} error={error} />,
	});
	void sendRpc<ProviderInfo[]>("providers.available", {}).then((res) => {
		if (res?.ok) providers.value = sortProviders(localizeProviderNames(res.payload || []));
		else error.value = refusalText(res, "providers:failedToLoadProviders");
	});
}
