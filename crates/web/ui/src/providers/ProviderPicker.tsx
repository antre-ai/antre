// The first step of the setup: which provider to add.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "../components/ui/Badge";
import { ActionCards, type Choice } from "../components/ui/ChoiceCards";
import { Notice } from "../components/ui/Notice";
import { Loading } from "../components/ui/States";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { showApiKeyForm } from "./ApiKeyForm";
import { showCustomProviderForm } from "./CustomProviderForm";
import { showLocalModels } from "./LocalModels";
import { localizeProviderNames } from "./names";
import { showOAuthSignIn } from "./OAuthSignIn";
import { showStep } from "./setup";
import type { ProviderInfo } from "./types";

function authBadge(provider: ProviderInfo): string {
	if (provider.isCustom) return t("providers:modal.custom");
	if (provider.authType === "oauth") return t("providers:badges.oauth");
	if (provider.authType === "local") return t("providers:badges.local");
	return t("providers:badges.apiKey");
}

/** A provider that is configured stays in the list: its key can change. */
function providerOption(provider: ProviderInfo): Choice<string> {
	return {
		value: provider.name,
		title: provider.displayName,
		badges: (
			<>
				{provider.configured ? <Badge tone="ok">{t("common:status.configured")}</Badge> : null}
				<Badge>{authBadge(provider)}</Badge>
			</>
		),
		"data-testid": "provider-choice",
	};
}

interface ProviderListProps {
	/** Null while they are being read. */
	providers: Signal<ProviderInfo[] | null>;
	error: Signal<string>;
}

function ProviderList({ providers, error }: ProviderListProps): VNode {
	const list = providers.value;
	if (error.value) return <Notice tone="error">{error.value}</Notice>;
	if (!list) return <Loading />;
	return (
		<>
			<ActionCards
				layout="list"
				label={t("providers:title")}
				options={list.map(providerOption)}
				onSelect={(name) => {
					const chosen = list.find((provider) => provider.name === name);
					if (chosen) showProviderForm(chosen);
				}}
			/>
			<ActionCards
				layout="list"
				label={t("providers:modal.openaiCompatible")}
				options={[
					{
						value: "custom",
						title: t("providers:modal.openaiCompatible"),
						badges: <Badge>{t("providers:modal.anyEndpoint")}</Badge>,
						"data-testid": "provider-choice-custom",
					},
				]}
				onSelect={() => showCustomProviderForm(openProviderModal)}
			/>
		</>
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
		title: () => t("providers:addLlm"),
		content: () => <ProviderList providers={providers} error={error} />,
	});
	void sendRpc<ProviderInfo[]>("providers.available", {}).then((res) => {
		if (res?.ok) providers.value = sortProviders(localizeProviderNames(res.payload || []));
		else error.value = t("providers:failedToLoadProviders");
	});
}
