// The two ways to add a server: one of the popular ones, or any other by its command or address.

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useRef } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { Disclosure } from "../../components/ui/Disclosure";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { Field } from "../../components/ui/Field";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Section } from "../../components/ui/Page";
import { Segmented } from "../../components/ui/Segmented";
import { TextAreaField } from "../../components/ui/Textarea";
import { t } from "../../i18n";
import { showToast } from "../../ui";
import {
	addServer,
	deriveNameFromCommand,
	deriveSseName,
	type FeaturedServer,
	featuredServers,
	isRemote,
	parseEnvLines,
	resolveTimeoutOrAbort,
	type Transport,
	transportLabel,
	transportOptions,
} from "./servers";

function FeaturedRow({ server }: { server: FeaturedServer }): VNode {
	const installing = useSignal(false);
	const configuring = useSignal(false);
	const args = useSignal((server.args || []).join(" "));
	const env = useSignal((server.envKeys || []).map((key) => `${key}=`).join("\n"));
	const url = useSignal(server.url || "");
	const headers = useSignal("");
	const opener = useRef<HTMLButtonElement>(null);
	const form = useRef<HTMLDivElement>(null);
	const remote = isRemote(server.transport);
	const needsConfig = Boolean(server.requiresConfig || server.envKeys?.length || remote);

	function closeForm(): void {
		if (form.current?.contains(document.activeElement)) opener.current?.focus();
		configuring.value = false;
	}

	function onAdd(): void {
		installing.value = true;
		const done = (): void => {
			installing.value = false;
			closeForm();
		};
		if (remote) {
			const address = url.value.trim();
			if (!address) {
				showToast(t("mcp:urlRequired"), "error");
				installing.value = false;
				return;
			}
			addServer({
				headers: parseEnvLines(headers.value),
				name: server.name,
				command: "",
				args: [],
				transport: "sse",
				url: address,
				request_timeout_secs: null,
			}).finally(done);
			return;
		}
		addServer({
			name: server.name,
			command: server.command,
			args: args.value.split(/\s+/).filter(Boolean),
			env: parseEnvLines(env.value),
			request_timeout_secs: null,
		}).finally(done);
	}

	return (
		<ListRow
			title={<span className="font-code">{server.name}</span>}
			badges={<Badge size="sm">{transportLabel(server.transport)}</Badge>}
			meta={server.desc}
			actions={
				needsConfig ? (
					<Button
						ref={opener}
						size="sm"
						aria-expanded={configuring.value}
						onClick={() => {
							configuring.value = !configuring.value;
						}}
					>
						{t("common:actions.configure")}
					</Button>
				) : (
					<Button size="sm" busy={installing.value} onClick={onAdd}>
						{installing.value ? t("mcp:adding") : t("common:actions.add")}
					</Button>
				)
			}
		>
			{configuring.value ? (
				<div ref={form} className="flex flex-col gap-4 py-2">
					{remote ? (
						<>
							<TextField
								mono
								label={t("mcp:serverUrlLabel")}
								value={url.value}
								onInput={(value) => {
									url.value = value;
								}}
							/>
							<TextAreaField
								mono
								label={t("mcp:headersLabel")}
								value={headers.value}
								onInput={(value) => {
									headers.value = value;
								}}
							/>
						</>
					) : (
						<>
							<TextField
								mono
								label={t("mcp:argumentsLabel")}
								value={args.value}
								onInput={(value) => {
									args.value = value;
								}}
							/>
							{server.envKeys?.length ? (
								<TextAreaField
									mono
									label={t("mcp:envLabel")}
									rows={server.envKeys.length}
									value={env.value}
									onInput={(value) => {
										env.value = value;
									}}
								/>
							) : null}
						</>
					)}
					<Actions align="end">
						<Button onClick={closeForm}>{t("common:actions.cancel")}</Button>
						<Button variant="primary" busy={installing.value} onClick={onAdd}>
							{installing.value ? t("mcp:adding") : t("mcp:confirm")}
						</Button>
					</Actions>
				</div>
			) : null}
		</ListRow>
	);
}

export function FeaturedSection(): VNode {
	return (
		<Section
			title={t("mcp:popularTitle")}
			actions={
				<span className="an-type-small">
					<ExternalLink href="https://github.com/modelcontextprotocol/servers">{t("mcp:browseAll")}</ExternalLink>
				</span>
			}
		>
			<List label={t("mcp:popularTitle")}>
				{featuredServers().map((server) => (
					<FeaturedRow key={server.name} server={server} />
				))}
			</List>
		</Section>
	);
}

export function CustomServerSection(): VNode {
	const transport = useSignal<Transport>("stdio");
	const command = useSignal("");
	const env = useSignal("");
	const url = useSignal("");
	const headers = useSignal("");
	const timeout = useSignal("");
	const adding = useSignal(false);
	const remote = isRemote(transport.value);
	const canAdd = (remote ? url.value : command.value).trim().length > 0;
	const detectedName = remote ? deriveSseName(url.value) : deriveNameFromCommand(command.value);

	function onAdd(): void {
		if (!canAdd) return;
		adding.value = true;
		const parsed = resolveTimeoutOrAbort(timeout.value, (busy) => {
			adding.value = busy;
		});
		if (!parsed.ok) return;
		if (remote) {
			addServer({
				name: detectedName || "remote",
				display_name: null,
				command: "",
				args: [],
				headers: parseEnvLines(headers.value),
				transport: transport.value,
				url: url.value.trim(),
				request_timeout_secs: parsed.value,
			})
				.then(() => {
					url.value = "";
					headers.value = "";
					timeout.value = "";
				})
				.finally(() => {
					adding.value = false;
				});
			return;
		}
		const parts = command.value.trim().split(/\s+/).filter(Boolean);
		addServer({
			name: detectedName || parts[0],
			display_name: null,
			command: parts[0],
			args: parts.slice(1),
			env: parseEnvLines(env.value),
			request_timeout_secs: parsed.value,
		})
			.then(() => {
				command.value = "";
				env.value = "";
				timeout.value = "";
			})
			.finally(() => {
				adding.value = false;
			});
	}

	return (
		<Section title={t("mcp:addCustomTitle")}>
			<form
				noValidate
				className="flex flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					onAdd();
				}}
			>
				<Field label={t("mcp:transport")}>
					<Segmented
						value={transport.value}
						options={transportOptions()}
						onChange={(value) => {
							transport.value = value;
						}}
					/>
				</Field>
				{remote ? (
					<>
						<TextField
							key="url"
							mono
							label={t("mcp:serverUrlLabel")}
							hint={<RichText text={t("mcp:sseUrlHint")} />}
							placeholder="https://mcp.linear.app/mcp"
							value={url.value}
							onInput={(value) => {
								url.value = value;
							}}
						/>
						<TextAreaField
							mono
							label={t("mcp:requestHeaders")}
							hint={<RichText text={t("mcp:headersHint")} />}
							placeholder="Authorization=Bearer ..."
							value={headers.value}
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
							placeholder="npx -y mcp-remote https://..."
							value={command.value}
							onInput={(value) => {
								command.value = value;
							}}
						/>
						<Disclosure label={t("mcp:envVars")}>
							<TextAreaField
								mono
								label={t("mcp:envLabel")}
								value={env.value}
								onInput={(value) => {
									env.value = value;
								}}
							/>
						</Disclosure>
					</>
				)}
				<TextField
					type="number"
					min="1"
					step="1"
					label={t("mcp:timeoutOverrideOptional")}
					placeholder={t("mcp:useGlobalDefault")}
					value={timeout.value}
					onInput={(value) => {
						timeout.value = value;
					}}
				/>
				<Actions>
					<Button type="submit" variant="primary" busy={adding.value} disabled={!canAdd}>
						{adding.value ? t("mcp:adding") : t("common:actions.add")}
					</Button>
				</Actions>
			</form>
		</Section>
	);
}
