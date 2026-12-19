// Changes a configured server. What is stored and secret is never shown, only replaced or cleared.

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { Field } from "../../components/ui/Field";
import { TextField } from "../../components/ui/Input";
import { KeyValue } from "../../components/ui/KeyValue";
import { SaveButton } from "../../components/ui/SaveButton";
import { Segmented } from "../../components/ui/Segmented";
import { TextAreaField } from "../../components/ui/Textarea";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { showToast } from "../../ui";
import {
	isRemote,
	type McpServer,
	parseEnvLines,
	parseNonEmptyEnvLines,
	refreshServers,
	remoteHeaderSummary,
	resolveTimeoutOrAbort,
	stdioEnvNames,
	stdioEnvSummary,
	transportOf,
	transportOptions,
} from "./servers";

interface ServerEditFormProps {
	server: McpServer;
	onClose: () => void;
}

export function ServerEditForm({ server, onClose }: ServerEditFormProps): VNode {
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
	const currentUrl = server.url?.trim() || "";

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
		saving.value = true;
		try {
			const parsed = resolveTimeoutOrAbort(timeout.value, (busy) => {
				saving.value = busy;
			});
			if (!parsed.ok) return;
			if (!(remote || command.value.trim())) {
				showToast(t("mcp:commandRequired"), "error");
				return;
			}
			const res = await sendRpc("mcp.update", {
				name: server.name,
				transport: transport.value,
				request_timeout_secs: parsed.value,
				display_name: server.display_name?.trim() || null,
				...(remote ? remoteChanges() : localChanges()),
			});
			if (res?.ok) {
				showToast(t("mcp:updated", { name: server.name }), "success");
				onClose();
			} else showToast(t("mcp:failedGeneric", { error: res?.error?.message || t("common:errors.unknown") }), "error");
			await refreshServers();
		} finally {
			saving.value = false;
		}
	}

	return (
		<div className="flex flex-col gap-4 py-2">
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
					<KeyValue items={[{ label: t("mcp:currentUrl"), value: currentUrl || t("mcp:urlHidden"), mono: true }]} />
					<TextField
						key="url"
						mono
						label={t("mcp:replaceUrl")}
						hint={<RichText text={t("mcp:replaceUrlHint")} />}
						placeholder={currentUrl || "https://mcp.example.com/mcp"}
						value={url.value}
						onInput={(value) => {
							url.value = value;
						}}
					/>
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
					<TextAreaField
						key="headers"
						mono
						label={t("mcp:replaceHeaders")}
						hint={clearHeaders.value ? t("mcp:clearHeadersWarning") : <RichText text={t("mcp:replaceHeadersHint")} />}
						placeholder="Authorization=Bearer ..."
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
				label={t("mcp:timeoutOverride")}
				placeholder={t("mcp:useGlobalDefault")}
				value={timeout.value}
				onInput={(value) => {
					timeout.value = value;
				}}
			/>
			<Actions align="end">
				<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
				<SaveButton saving={saving.value} onClick={save} />
			</Actions>
		</div>
	);
}
