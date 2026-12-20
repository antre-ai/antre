// Changes a configured server. What is stored and secret is never shown, only replaced or cleared.

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { Field } from "../../components/ui/Field";
import { useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { KeyValue } from "../../components/ui/KeyValue";
import { Notice } from "../../components/ui/Notice";
import { SaveButton } from "../../components/ui/SaveButton";
import { Segmented } from "../../components/ui/Segmented";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { reasonOf } from "../../refusal";
import { showToast } from "../../ui";
import {
	isRemote,
	listedServer,
	type McpServer,
	oauthCallbackUrl,
	parseEnvLines,
	parseNonEmptyEnvLines,
	parseTimeout,
	refreshServers,
	remoteHeaderSummary,
	START_TIMEOUT_MS,
	serverLabel,
	stdioEnvNames,
	stdioEnvSummary,
	tellsWhyStopped,
	transportOf,
	transportOptions,
} from "./servers";

export interface ServerProblem {
	title: string;
	reason: string;
}

/** The answer of `mcp.update`, which refuses only a change it could not save. */
interface McpUpdateResult {
	startError?: string;
	authUrl?: string;
}

interface ServerEditFormProps {
	server: McpServer;
	onClose: () => void;
	/** The change is saved, and what went wrong afterwards is for the row to keep. */
	onProblem: (problem: ServerProblem) => void;
}

export function ServerEditForm({ server, onClose, onProblem }: ServerEditFormProps): VNode {
	const name = useSignal(serverLabel(server));
	const transport = useSignal(transportOf(server.transport));
	const command = useSignal(server.command || "");
	const args = useSignal((server.args || []).join(" "));
	const env = useSignal(
		stdioEnvNames(server)
			.map((name) => `${name}=`)
			.join("\n"),
	);
	const clearEnv = useSignal(false);
	const url = useSignal("");
	const headers = useSignal("");
	const clearHeaders = useSignal(false);
	const timeout = useSignal(server.request_timeout_secs == null ? "" : String(server.request_timeout_secs));
	const saving = useSignal(false);
	const errors = useFormErrors();
	const currentUrl = server.url?.trim() || "";
	const wasRemote = isRemote(server.transport);

	function remoteChanges(): Record<string, unknown> {
		const changes: Record<string, unknown> = { command: "", args: [] };
		if (url.value.trim()) changes.url = url.value.trim();
		if (clearHeaders.value) changes.headers = {};
		else if (headers.value.trim()) changes.headers = parseEnvLines(headers.value);
		return changes;
	}

	function localChanges(): Record<string, unknown> {
		const changes: Record<string, unknown> = {
			command: command.value.trim(),
			args: args.value.split(/\s+/).filter(Boolean),
			headers: {},
			url: null,
		};
		const envUpdates = parseNonEmptyEnvLines(env.value);
		if (clearEnv.value) changes.env = {};
		else if (Object.keys(envUpdates).length) changes.env = envUpdates;
		return changes;
	}

	async function save(): Promise<void> {
		const remote = isRemote(transport.value);
		const parsed = parseTimeout(timeout.value);
		const wrong = {
			command: remote || command.value.trim() ? null : t("mcp:commandRequired"),
			url: remote && !wasRemote && !url.value.trim() ? t("mcp:urlRequired") : null,
			timeout: "error" in parsed ? parsed.error : null,
		};
		if (!errors.accept(wrong) || "error" in parsed) return;
		saving.value = true;
		const displayName = name.value.trim();
		const changes: Record<string, unknown> = {
			name: server.name,
			transport: transport.value,
			request_timeout_secs: parsed.value,
			display_name: displayName && displayName !== server.name ? displayName : null,
			...(remote ? remoteChanges() : localChanges()),
		};
		if (remote) changes.redirectUri = oauthCallbackUrl();
		const label = displayName || server.name;
		const res = await sendRpc<McpUpdateResult>("mcp.update", changes, START_TIMEOUT_MS);
		await refreshServers();
		if (res.ok) {
			tellStart(label, res.payload ?? {});
			onClose();
		} else errors.refuse(reasonOf(res.error));
		saving.value = false;
	}

	/** The change is saved: what is left to tell is how the server started again. */
	function tellStart(label: string, { authUrl, startError }: McpUpdateResult): void {
		if (authUrl) {
			showToast(t("mcp:oauthRequiredFor", { name: label }), "success");
			window.open(authUrl, "_blank", "noopener,noreferrer");
		} else if (startError) {
			const title = t("mcp:savedNotStarted", { name: label });
			if (tellsWhyStopped(listedServer(server.name))) showToast(title, "warning");
			else onProblem({ title, reason: startError });
		} else showToast(t("mcp:updated", { name: label }), "success");
	}

	return (
		<form
			noValidate
			className="flex flex-col gap-4 py-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (!saving.value) void save();
			}}
		>
			<TextField
				label={t("mcp:nameLabel")}
				hint={<RichText text={t("mcp:nameFixedHint", { name: server.name })} />}
				placeholder={server.name}
				value={name.value}
				onInput={(value) => {
					name.value = value;
				}}
			/>
			<Field label={t("mcp:transport")}>
				<Segmented
					value={transport.value}
					options={transportOptions()}
					onChange={(value) => {
						transport.value = value;
					}}
				/>
			</Field>
			{isRemote(transport.value) ? (
				<>
					{wasRemote ? (
						<KeyValue items={[{ label: t("mcp:currentUrl"), value: currentUrl || t("mcp:urlHidden"), mono: true }]} />
					) : null}
					<TextField
						key="url"
						mono
						label={t(wasRemote ? "mcp:replaceUrl" : "mcp:serverUrlLabel")}
						hint={<RichText text={t(wasRemote ? "mcp:replaceUrlHint" : "mcp:firstUrlHint")} />}
						{...errors.field("url")}
						required={!wasRemote}
						placeholder={currentUrl || "https://mcp.example.com/mcp"}
						value={url.value}
						onInput={(value) => {
							url.value = value;
						}}
					/>
					{wasRemote ? (
						<>
							<KeyValue items={[{ label: t("mcp:currentHeaders"), value: remoteHeaderSummary(server), mono: true }]} />
							<Actions>
								<Button
									size="sm"
									onClick={() => {
										clearHeaders.value = !clearHeaders.value;
									}}
								>
									{clearHeaders.value ? t("mcp:keepHeaders") : t("mcp:clearHeaders")}
								</Button>
							</Actions>
						</>
					) : null}
					<TextAreaField
						key="headers"
						mono
						label={t(wasRemote ? "mcp:replaceHeaders" : "mcp:requestHeaders")}
						hint={
							clearHeaders.value ? (
								t("mcp:clearHeadersWarning")
							) : (
								<RichText text={t(wasRemote ? "mcp:replaceHeadersHint" : "mcp:headersHint")} />
							)
						}
						placeholder="Authorization=Bearer …"
						value={headers.value}
						disabled={clearHeaders.value}
						onInput={(value) => {
							headers.value = value;
						}}
					/>
				</>
			) : (
				<>
					<TextField
						key="command"
						mono
						label={t("mcp:commandLabel")}
						{...errors.field("command")}
						required
						value={command.value}
						onInput={(value) => {
							command.value = value;
						}}
					/>
					<TextField
						key="args"
						mono
						label={t("mcp:argumentsLabel")}
						value={args.value}
						onInput={(value) => {
							args.value = value;
						}}
					/>
					<KeyValue items={[{ label: t("mcp:currentEnv"), value: stdioEnvSummary(server), mono: true }]} />
					<Actions>
						<Button
							size="sm"
							onClick={() => {
								clearEnv.value = !clearEnv.value;
							}}
						>
							{clearEnv.value ? t("mcp:keepEnv") : t("mcp:clearEnv")}
						</Button>
					</Actions>
					<TextAreaField
						key="env"
						mono
						rows={2}
						label={t("mcp:replaceEnv")}
						hint={clearEnv.value ? t("mcp:clearEnvWarning") : t("mcp:envHint")}
						value={env.value}
						disabled={clearEnv.value}
						onInput={(value) => {
							env.value = value;
						}}
					/>
				</>
			)}
			<TextField
				type="number"
				min="1"
				step="1"
				label={t("mcp:timeoutOverrideOptional")}
				{...errors.field("timeout")}
				placeholder={t("mcp:useGlobalDefault")}
				value={timeout.value}
				onInput={(value) => {
					timeout.value = value;
				}}
			/>
			{errors.refusal ? (
				<Notice tone="error" title={t("mcp:saveFailed")}>
					{errors.refusal}
				</Notice>
			) : null}
			<Actions>
				<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
				<SaveButton type="submit" saving={saving.value} />
			</Actions>
		</form>
	);
}
