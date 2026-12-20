// The tabs of the engines that run elsewhere: Vercel and Daytona.

import type { ComponentChildren, VNode } from "preact";
import { Badge } from "../../components/ui/Badge";
import { Actions } from "../../components/ui/Card";
import { RetryNotice } from "../../components/ui/Failures";
import { type FieldErrors, type FormErrors, useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { FormMessage } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { SaveButton } from "../../components/ui/SaveButton";
import { t } from "../../i18n";
import {
	daytonaApiKey,
	daytonaApiUrl,
	fetchRemoteBackends,
	remoteConfig,
	remoteErr,
	remoteLoading,
	remoteNotRead,
	remoteSaved,
	remoteSaving,
	saveRemoteBackend,
	vercelProjectId,
	vercelTeamId,
	vercelToken,
} from "./state";

interface RemoteBackendFormProps {
	backend: "vercel" | "daytona";
	name: string;
	title: string;
	hint: string;
	errors: FormErrors;
	/** What the server needs and is not typed, by field. */
	missing: () => FieldErrors;
	config: () => Record<string, string>;
	children: ComponentChildren;
}

/** Leaves out the fields that are empty, which the server then keeps as they are. */
function filled(fields: Record<string, string>): Record<string, string> {
	return Object.fromEntries(
		Object.entries(fields)
			.map(([name, value]) => [name, value.trim()])
			.filter(([, value]) => value),
	);
}

function RemoteBackendForm({
	backend,
	name,
	title,
	hint,
	errors,
	missing,
	config,
	children,
}: RemoteBackendFormProps): VNode {
	const configured = !!remoteConfig.value?.[backend]?.configured;
	if (remoteNotRead.value) {
		return (
			<Section title={title} hint={hint}>
				<RetryNotice
					title={t("common:errors.remoteBackendLoadFailed")}
					retrying={remoteLoading.value}
					onRetry={fetchRemoteBackends}
				>
					{remoteNotRead.value}
				</RetryNotice>
			</Section>
		);
	}
	return (
		<Section
			title={title}
			hint={hint}
			actions={
				<Badge tone={configured ? "ok" : "neutral"}>
					{configured ? t("common:status.configured") : t("images:notConfigured")}
				</Badge>
			}
		>
			<form
				noValidate
				className="flex max-w-160 flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					if (errors.accept(missing())) saveRemoteBackend(backend, config());
				}}
			>
				{children}
				<Actions>
					<SaveButton type="submit" saving={remoteSaving.value === backend} />
					<FormMessage
						error={remoteErr.value}
						success={remoteSaved.value === backend ? t("images:remoteSaved", { name }) : undefined}
					/>
				</Actions>
			</form>
		</Section>
	);
}

/** The state of a secret that is never sent back to the browser. */
function secretPlaceholder(
	backend: { configured: boolean; from_env?: boolean } | undefined,
	fromEnv: string,
): string | undefined {
	if (backend?.from_env) return fromEnv;
	return backend?.configured ? t("images:setInConfig") : undefined;
}

export function VercelTab(): VNode {
	const saved = remoteConfig.value?.vercel;
	const errors = useFormErrors();
	return (
		<RemoteBackendForm
			backend="vercel"
			name="Vercel"
			title={t("images:vercelTitle")}
			hint={t("images:vercelHint")}
			errors={errors}
			missing={() => ({
				token: vercelToken.value.trim() || saved?.configured ? null : t("images:vercelTokenRequired"),
				project: vercelProjectId.value.trim() ? null : t("images:projectIdRequired"),
			})}
			config={() =>
				filled({ token: vercelToken.value, project_id: vercelProjectId.value, team_id: vercelTeamId.value })
			}
		>
			<TextField
				{...errors.field("token")}
				type="password"
				mono
				required={!saved?.configured}
				label={t("images:vercelToken")}
				hint={saved?.from_env ? t("images:vercelEnvManaged") : undefined}
				placeholder={secretPlaceholder(saved, t("images:vercelFromEnv"))}
				disabled={saved?.from_env}
				value={vercelToken.value}
				onInput={(value) => {
					vercelToken.value = value;
				}}
			/>
			<div className="grid gap-4 md:grid-cols-2">
				<TextField
					{...errors.field("project")}
					mono
					required
					label={t("images:projectId")}
					value={vercelProjectId.value}
					onInput={(value) => {
						vercelProjectId.value = value;
					}}
				/>
				<TextField
					mono
					label={t("images:teamId")}
					value={vercelTeamId.value}
					onInput={(value) => {
						vercelTeamId.value = value;
					}}
				/>
			</div>
		</RemoteBackendForm>
	);
}

export function DaytonaTab(): VNode {
	const saved = remoteConfig.value?.daytona;
	const errors = useFormErrors();
	return (
		<RemoteBackendForm
			backend="daytona"
			name="Daytona"
			title="Daytona"
			hint={t("images:daytonaHint")}
			errors={errors}
			missing={() => ({
				key: daytonaApiKey.value.trim() || saved?.configured ? null : t("images:daytonaKeyRequired"),
			})}
			config={() => filled({ api_key: daytonaApiKey.value, api_url: daytonaApiUrl.value })}
		>
			<TextField
				{...errors.field("key")}
				type="password"
				mono
				required={!saved?.configured}
				label={t("images:daytonaKey")}
				hint={saved?.from_env ? t("images:daytonaEnvManaged") : undefined}
				placeholder={secretPlaceholder(saved, t("images:daytonaFromEnv"))}
				disabled={saved?.from_env}
				value={daytonaApiKey.value}
				onInput={(value) => {
					daytonaApiKey.value = value;
				}}
			/>
			<TextField
				mono
				label={t("images:daytonaUrl")}
				value={daytonaApiUrl.value}
				onInput={(value) => {
					daytonaApiUrl.value = value;
				}}
			/>
		</RemoteBackendForm>
	);
}
