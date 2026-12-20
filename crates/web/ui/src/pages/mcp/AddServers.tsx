// The two ways to add a server: one of the popular ones, or any other by its command or address.

import { type Signal, useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { RichText } from "../../components/RichText";
import { SettingsHint } from "../../components/SettingsHint";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { Dialog } from "../../components/ui/Dialog";
import { Disclosure } from "../../components/ui/Disclosure";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { Field } from "../../components/ui/Field";
import { useFormErrors } from "../../components/ui/form-errors";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { Segmented } from "../../components/ui/Segmented";
import { TextAreaField } from "../../components/ui/Textarea";
import { t } from "../../i18n";
import {
	type AddOutcome,
	addServer,
	deriveNameFromCommand,
	deriveSseName,
	type FeaturedServer,
	featuredServers,
	isRemote,
	listedServer,
	parseEnvLines,
	parseTimeout,
	serverId,
	serverLabel,
	servers,
	serverToEdit,
	type Transport,
	transportLabel,
	transportOptions,
} from "./servers";

/** Why the last add failed. A server that was saved all the same has its own row, which takes over once it changes. */
function addProblem(outcome: Signal<AddOutcome | null>): VNode | null {
	if (!outcome.value || outcome.value.ok) return null;
	const { name, saved, reason } = outcome.value;
	const onDismiss = (): void => {
		outcome.value = null;
	};
	if (!saved) {
		return (
			<Notice tone="error" title={t("mcp:notAdded", { name })} onDismiss={onDismiss}>
				{reason}
			</Notice>
		);
	}
	const listed = listedServer(saved.name);
	if (!listed?.enabled || listed.state === "running" || listed.last_error !== saved.last_error) return null;
	return (
		<Notice
			tone="error"
			title={t("mcp:addedNotStarted", { name: serverLabel(listed) })}
			onDismiss={onDismiss}
			actions={
				<Button
					size="sm"
					onClick={() => {
						serverToEdit.value = saved.name;
					}}
				>
					{t("mcp:editServer")}
				</Button>
			}
		>
			{reason}
		</Notice>
	);
}

function FeaturedRow({ server }: { server: FeaturedServer }): VNode {
	const adding = useSignal(false);
	const configuring = useSignal(false);
	const args = useSignal((server.args || []).join(" "));
	const env = useSignal((server.envKeys || []).map((key) => `${key}=`).join("\n"));
	const url = useSignal(server.url || "");
	const errors = useFormErrors();
	const headers = useSignal("");
	const outcome = useSignal<AddOutcome | null>(null);
	const remote = isRemote(server.transport);
	const needsConfig = remote || Boolean(server.argsHint || server.envKeys);

	function closeForm(): void {
		configuring.value = false;
	}

	async function add(): Promise<void> {
		const address = url.value.trim();
		if (!errors.accept({ url: remote && !address ? t("mcp:urlRequired") : null })) return;
		adding.value = true;
		outcome.value = null;
		const result = await addServer({
			name: server.name,
			request_timeout_secs: null,
			...(remote
				? { command: "", args: [], headers: parseEnvLines(headers.value), transport: "sse", url: address }
				: {
						command: server.command,
						args: args.value.split(/\s+/).filter(Boolean),
						env: parseEnvLines(env.value),
					}),
		});
		adding.value = false;
		outcome.value = result;
		if (result.ok || result.saved) closeForm();
	}

	const problem = addProblem(outcome);
	return (
		<ListRow
			title={<span className="font-code">{server.name}</span>}
			badges={
				<>
					<Badge size="sm">{transportLabel(server.transport)}</Badge>
					{servers.value.some((entry) => entry.name === server.name) ? (
						<Badge size="sm" tone="ok">
							{t("mcp:featured.added")}
						</Badge>
					) : null}
				</>
			}
			meta={server.desc}
			nameActions
			actions={
				needsConfig ? (
					<Button
						size="sm"
						aria-expanded={configuring.value}
						onClick={() => {
							configuring.value = !configuring.value;
						}}
					>
						{t("common:actions.configure")}
					</Button>
				) : (
					<Button size="sm" busy={adding.value} onClick={add}>
						{adding.value ? t("mcp:adding") : t("common:actions.add")}
					</Button>
				)
			}
		>
			{configuring.value ? (
				<form
					data-opened
					noValidate
					className="flex flex-col gap-4 py-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (!adding.value) void add();
					}}
				>
					{server.note ? <p className="an-type-small text-ink-muted">{server.note}</p> : null}
					{remote ? (
						<>
							<TextField
								mono
								label={t("mcp:serverUrlLabel")}
								{...errors.field("url")}
								required
								value={url.value}
								onInput={(value) => {
									url.value = value;
								}}
							/>
							<TextAreaField
								mono
								label={t("mcp:requestHeaders")}
								value={headers.value}
								onInput={(value) => {
									headers.value = value;
								}}
							/>
						</>
					) : (
						<>
							<TextAreaField
								mono
								rows={2}
								label={t("mcp:argumentsLabel")}
								hint={server.argsHint}
								value={args.value}
								onInput={(value) => {
									args.value = value;
								}}
							/>
							{server.envKeys?.length ? (
								<TextAreaField
									mono
									label={t("mcp:envLabel")}
									hint={server.envHint}
									rows={server.envKeys.length}
									value={env.value}
									onInput={(value) => {
										env.value = value;
									}}
								/>
							) : null}
						</>
					)}
					{problem}
					<Actions>
						<Button onClick={closeForm}>{t("common:actions.cancel")}</Button>
						<Button type="submit" variant="primary" busy={adding.value}>
							{adding.value ? t("mcp:adding") : t("mcp:add")}
						</Button>
					</Actions>
				</form>
			) : (
				problem
			)}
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

/** What a server can do once it is added. */
export function TrustNotice(): VNode {
	return (
		<Notice tone="warn" title={t("mcp:trustTitle")}>
			<p>
				<RichText text={t("mcp:trustLocal")} />
			</p>
			<p>{t("mcp:trustRemote")}</p>
		</Notice>
	);
}

interface AddServerDialogProps {
	onClose: () => void;
}

/** Any server, by its command or address. Closes once the server is in the list. */
export function AddServerDialog({ onClose }: AddServerDialogProps): VNode {
	const transport = useSignal<Transport>("stdio");
	const name = useSignal("");
	const command = useSignal("");
	const env = useSignal("");
	const url = useSignal("");
	const headers = useSignal("");
	const timeout = useSignal("");
	const errors = useFormErrors();
	const adding = useSignal(false);
	const outcome = useSignal<AddOutcome | null>(null);
	const remote = isRemote(transport.value);
	const parts = command.value.trim().split(/\s+/).filter(Boolean);
	const address = url.value.trim();
	const guessedName = remote ? deriveSseName(address) : deriveNameFromCommand(command.value);
	const displayName = name.value.trim();
	const technicalName = serverId(displayName) || guessedName || (remote ? "remote" : parts[0]) || "";
	const missing = remote ? !address : parts.length === 0;

	async function add(): Promise<void> {
		if (missing || adding.value) return;
		const parsed = parseTimeout(timeout.value);
		if (!errors.accept({ timeout: "error" in parsed ? parsed.error : null }) || "error" in parsed) return;
		adding.value = true;
		outcome.value = null;
		const result = await addServer({
			name: technicalName,
			display_name: displayName && displayName !== technicalName ? displayName : null,
			request_timeout_secs: parsed.value,
			...(remote
				? { command: "", args: [], headers: parseEnvLines(headers.value), transport: transport.value, url: address }
				: { command: parts[0], args: parts.slice(1), env: parseEnvLines(env.value) }),
		});
		adding.value = false;
		outcome.value = result;
		// A server that was saved is changed from its row: sending the form again would add a copy.
		if (result.ok || result.saved) onClose();
	}

	return (
		<Dialog
			open
			onClose={onClose}
			title={t("mcp:addCustomTitle")}
			onSubmit={() => void add()}
			footer={
				<>
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<Button
						type="submit"
						variant="primary"
						busy={adding.value}
						disabledReason={missing ? t(remote ? "mcp:urlRequired" : "mcp:commandRequired") : undefined}
					>
						{adding.value ? t("mcp:adding") : t("mcp:add")}
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-4">
				<TrustNotice />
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
							hint={<SettingsHint text={t("mcp:sseUrlHint")} section="environment" />}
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
							placeholder="Authorization=Bearer …"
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
							placeholder="npx -y mcp-remote https://…"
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
					label={t("mcp:nameOptional")}
					hint={displayName || !missing ? <RichText text={t("mcp:nameHint", { name: technicalName })} /> : undefined}
					placeholder={guessedName}
					value={name.value}
					onInput={(value) => {
						name.value = value;
					}}
				/>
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
				{addProblem(outcome)}
			</div>
		</Dialog>
	);
}
