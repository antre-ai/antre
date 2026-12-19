// ── Open provider modal implementation ───────────────────────
//
// Separated to break circular dependency: shared.ts defines the
// openProviderModal stub that dynamically imports this module,
// and this module imports from the sub-modules that depend on shared.ts.

import { sendRpc } from "../helpers";
import { t } from "../i18n";
import type { RpcResponse } from "../types";
import { showApiKeyForm, showOAuthFlow } from "./auth-flow";
import { showCustomProviderForm } from "./custom-provider";
import { showLocalModelFlow } from "./local-models";
import { localizeProviderNames } from "./names";
import { els } from "./shared";
import type { ProviderInfo } from "./types";

function showProviderForm(provider: ProviderInfo): void {
	if (provider.authType === "oauth") showOAuthFlow(provider);
	else if (provider.authType === "local") showLocalModelFlow(provider);
	else showApiKeyForm(provider);
}

/** Open the setup form of one provider, to change its key or sign in again. */
export function openProviderSetupImpl(provider: ProviderInfo): void {
	els().modal.classList.remove("hidden");
	showProviderForm(provider);
}

export function openProviderModalImpl(): void {
	const m = els();
	m.modal.classList.remove("hidden");
	m.title.textContent = t("providers:addLlm");
	m.body.textContent = t("common:status.loading");
	sendRpc<ProviderInfo[]>("providers.available", {}).then((res: RpcResponse<ProviderInfo[]>) => {
		if (!res?.ok) {
			m.body.textContent = t("providers:failedToLoadProviders");
			return;
		}
		const providers = localizeProviderNames((res.payload as ProviderInfo[]) || []);

		providers.sort((a: ProviderInfo, b: ProviderInfo) => {
			const aOrder = Number.isFinite(a.uiOrder) ? a.uiOrder! : Number.MAX_SAFE_INTEGER;
			const bOrder = Number.isFinite(b.uiOrder) ? b.uiOrder! : Number.MAX_SAFE_INTEGER;
			if (aOrder !== bOrder) return aOrder - bOrder;
			return a.displayName.localeCompare(b.displayName);
		});

		m.body.textContent = "";
		providers.forEach((p: ProviderInfo) => {
			const item = document.createElement("div");
			// Don't gray out configured providers - users can add multiple
			item.className = "provider-item";
			const name = document.createElement("span");
			name.className = "provider-item-name";
			name.textContent = p.displayName;
			item.appendChild(name);

			const badges = document.createElement("div");
			badges.className = "badge-row";

			if (p.configured) {
				const check = document.createElement("span");
				check.className = "provider-item-badge configured";
				check.textContent = "configured";
				badges.appendChild(check);
			}

			if (p.isCustom) {
				const customBadge = document.createElement("span");
				customBadge.className = "provider-item-badge api-key";
				customBadge.textContent = t("providers:modal.custom");
				badges.appendChild(customBadge);
			} else {
				const badge = document.createElement("span");
				badge.className = `provider-item-badge ${p.authType}`;
				if (p.authType === "oauth") {
					badge.textContent = t("providers:badges.oauth");
				} else if (p.authType === "local") {
					badge.textContent = t("providers:badges.local");
				} else {
					badge.textContent = t("providers:badges.apiKey");
				}
				badges.appendChild(badge);
			}
			item.appendChild(badges);

			item.addEventListener("click", () => showProviderForm(p));
			m.body.appendChild(item);
		});

		// Separator + "OpenAI Compatible" entry
		const separator = document.createElement("div");
		separator.className = "border-t border-[var(--border)] my-2";
		m.body.appendChild(separator);

		const customItem = document.createElement("div");
		customItem.className = "provider-item";

		const customName = document.createElement("span");
		customName.className = "provider-item-name";
		customName.textContent = t("providers:modal.openaiCompatible");
		customItem.appendChild(customName);

		const customBadges = document.createElement("div");
		customBadges.className = "badge-row";
		const anyBadge = document.createElement("span");
		anyBadge.className = "provider-item-badge api-key";
		anyBadge.textContent = t("providers:modal.anyEndpoint");
		customBadges.appendChild(anyBadge);
		customItem.appendChild(customBadges);

		customItem.addEventListener("click", showCustomProviderForm);
		m.body.appendChild(customItem);
	});
}
