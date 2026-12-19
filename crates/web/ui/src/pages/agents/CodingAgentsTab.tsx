// ── Coding agents tab ───────────────────────────────────────
//
// External agents (Claude Code, Codex, Gemini CLI, opencode, ACP agents the
// user adds): start a session on one, resume one of its earlier sessions,
// add or remove ACP agents by their launch command.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import { TextField } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { MenuButton, type MenuItem } from "../../components/ui/Menu";
import { FormMessage, Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { PathText } from "../../components/ui/PathText";
import { SaveButton } from "../../components/ui/SaveButton";
import { EmptyState, Loading } from "../../components/ui/States";
import { TextAreaField } from "../../components/ui/Textarea";
import { confirmAction } from "../../confirm";
import { formatDateTime } from "../../format";
import { useTranslation } from "../../i18n";
import { navigate, sessionPath } from "../../router";
import { useRowFocus } from "../../row-focus";
import {
	externalAgents,
	externalAgentsError,
	externalAgentsLoaded,
	fetchExternalAgents,
	infoIdentity,
	listAgentSessions,
	removeCustomAgent,
	saveCustomAgent,
	startAgentSession,
} from "../../stores/external-agents-store";
import type { ExternalAgentInfo, ExternalSessionSummary } from "../../types";
import { showToast } from "../../ui";

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function openStartedSession(sessionKey: string): Promise<void> {
	const { fetchSessions } = await import("../../sessions");
	await fetchSessions();
	navigate(sessionPath(sessionKey));
}

// ── Resume dialog ───────────────────────────────────────────

interface ResumeDialogProps {
	agent: ExternalAgentInfo;
	onClose: () => void;
}

function ResumeDialog({ agent, onClose }: ResumeDialogProps): VNode {
	const { t } = useTranslation("agents");
	const [sessions, setSessions] = useState<ExternalSessionSummary[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);

	useEffect(() => {
		listAgentSessions(agent)
			.then(setSessions)
			.catch((err: unknown) => setError(errorText(err)));
	}, [agent]);

	async function resume(summary: ExternalSessionSummary): Promise<void> {
		setBusyId(summary.sessionId);
		try {
			const started = await startAgentSession(agent, {
				externalSessionId: summary.sessionId,
				label: summary.title || undefined,
			});
			showToast(t("coding.imported", { count: started.imported }), "success");
			onClose();
			await openStartedSession(started.sessionKey);
		} catch (err) {
			showToast(t("coding.startFailed", { error: errorText(err) }), "error");
		} finally {
			setBusyId(null);
		}
	}

	function content(): VNode {
		if (error) return <Notice tone="error">{t("coding.sessionsFailed", { error })}</Notice>;
		if (sessions === null) return <Loading label={t("coding.loadingSessions")} />;
		if (sessions.length === 0) return <EmptyState icon="clock" title={t("coding.noSessions")} />;
		return (
			<List label={t("coding.resumeTitle", { name: agent.name })}>
				{sessions.map((summary) => (
					<ListRow
						key={summary.sessionId}
						title={summary.title || t("coding.untitled")}
						meta={
							<>
								{summary.cwd ? (
									<div>
										<PathText path={summary.cwd} />
									</div>
								) : null}
								{formatDateTime(summary.updatedAt)}
							</>
						}
						actions={
							<Button
								size="sm"
								busy={busyId === summary.sessionId}
								disabled={busyId !== null && busyId !== summary.sessionId}
								onClick={() => void resume(summary)}
							>
								{t("coding.resumeAction")}
							</Button>
						}
					/>
				))}
			</List>
		);
	}

	return (
		<Dialog
			open
			onClose={onClose}
			title={t("coding.resumeTitle", { name: agent.name })}
			subtitle={t("coding.resumeIntro")}
		>
			{content()}
		</Dialog>
	);
}

// ── Add agent dialog ────────────────────────────────────────

function AddAgentDialog({ onClose }: { onClose: () => void }): VNode {
	const { t } = useTranslation("agents");
	const [name, setName] = useState("");
	const [command, setCommand] = useState("");
	const [args, setArgs] = useState("");
	const [missing, setMissing] = useState<"name" | "command" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	async function save(): Promise<void> {
		const needed = name.trim() ? (command.trim() ? null : "command") : "name";
		setMissing(needed);
		setError(null);
		if (needed) {
			document.getElementById(`custom-agent-${needed}`)?.focus();
			return;
		}
		setSaving(true);
		try {
			await saveCustomAgent({
				name,
				command,
				args: args
					.split("\n")
					.map((arg) => arg.trim())
					.filter(Boolean),
			});
			onClose();
		} catch (err) {
			setError(t("coding.saveFailed", { error: errorText(err) }));
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog
			open
			onClose={onClose}
			title={t("coding.addTitle")}
			subtitle={t("coding.addIntro")}
			onSubmit={() => void save()}
			footer={
				<>
					<FormMessage error={error} />
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<SaveButton type="submit" saving={saving} label={t("coding.save")} />
				</>
			}
		>
			<TextField
				id="custom-agent-name"
				label={t("coding.name")}
				value={name}
				onInput={setName}
				error={missing === "name" ? t("page.nameRequired") : undefined}
				required
			/>
			<TextField
				id="custom-agent-command"
				label={t("coding.command")}
				value={command}
				onInput={setCommand}
				hint={t("coding.commandHint")}
				error={missing === "command" ? t("coding.commandRequired") : undefined}
				mono
				required
			/>
			<TextAreaField id="custom-agent-args" label={t("coding.args")} value={args} onInput={setArgs} rows={3} mono />
		</Dialog>
	);
}

// ── Agent row ───────────────────────────────────────────────

interface CodingAgentRowProps {
	agent: ExternalAgentInfo;
	onResume: (agent: ExternalAgentInfo) => void;
	onRemove: (agent: ExternalAgentInfo) => void;
}

function CodingAgentRow({ agent, onResume, onRemove }: CodingAgentRowProps): VNode {
	const { t } = useTranslation("agents");
	const [starting, setStarting] = useState(false);

	async function start(): Promise<void> {
		setStarting(true);
		try {
			const started = await startAgentSession(agent);
			await openStartedSession(started.sessionKey);
		} catch (err) {
			showToast(t("coding.startFailed", { error: errorText(err) }), "error");
		} finally {
			setStarting(false);
		}
	}

	const command = [agent.command, ...(agent.args || [])].filter(Boolean).join(" ");
	const menu: MenuItem[] = [];
	if (agent.installed && agent.isAcp) {
		menu.push({ id: "resume", label: t("coding.resume"), icon: "clock", onSelect: () => onResume(agent) });
	}
	if (agent.custom) {
		menu.push({
			id: "remove",
			label: t("coding.remove"),
			icon: "trash",
			danger: true,
			onSelect: () => onRemove(agent),
		});
	}
	const menuLabel = t("chat:a11y.actionsFor", { name: agent.name });

	return (
		<ListRow
			data-agent={infoIdentity(agent)}
			title={agent.name}
			badges={
				<>
					{agent.isAcp ? <Badge outline>{t("coding.acp")}</Badge> : null}
					{agent.custom ? <Badge outline>{t("coding.custom")}</Badge> : null}
				</>
			}
			meta={
				agent.custom ? (
					<PathText path={command} className="font-code" />
				) : (
					<code className="font-code">{agent.kind}</code>
				)
			}
			actions={
				<>
					{agent.installed ? (
						<Button size="sm" busy={starting} onClick={() => void start()}>
							{t("coding.start")}
						</Button>
					) : null}
					{menu.length > 0 ? (
						<MenuButton label={menuLabel} getMenu={() => ({ label: menuLabel, items: menu })} />
					) : null}
				</>
			}
		/>
	);
}

// ── Tab ─────────────────────────────────────────────────────

interface CodingAgentsTabProps {
	/** Shows the dialog that adds one; its button is in the header of the page. */
	adding: boolean;
	onAdded: () => void;
}

export function CodingAgentsTab({ adding, onAdded }: CodingAgentsTabProps): VNode {
	const { t } = useTranslation("agents");
	const [resuming, setResuming] = useState<ExternalAgentInfo | null>(null);

	useEffect(() => {
		void fetchExternalAgents();
	}, []);

	const installed = externalAgents.value.filter((agent) => agent.installed);
	const others = externalAgents.value.filter((agent) => !agent.installed);
	const { listRef, leaving } = useRowFocus([...installed, ...others].map(infoIdentity));

	async function remove(agent: ExternalAgentInfo): Promise<void> {
		if (!agent.agentId) return;
		const yes = await confirmAction({
			title: t("coding.removeConfirm", { name: agent.name }),
			text: t("coding.removeConfirmText"),
			confirmLabel: t("coding.removeAgent"),
			tone: "danger",
		});
		if (!yes) return;
		leaving(infoIdentity(agent));
		try {
			await removeCustomAgent(agent.agentId);
		} catch (err) {
			showToast(t("coding.removeFailed", { error: errorText(err) }), "error");
		}
	}

	function rows(agents: ExternalAgentInfo[], label: string): VNode {
		return (
			<List label={label}>
				{agents.map((agent) => (
					<CodingAgentRow
						key={infoIdentity(agent)}
						agent={agent}
						onResume={setResuming}
						onRemove={(removed) => void remove(removed)}
					/>
				))}
			</List>
		);
	}

	function content(): VNode {
		if (externalAgentsError.value && !externalAgentsLoaded.value) {
			return (
				<Notice
					tone="error"
					actions={
						<Button
							size="sm"
							onClick={() => {
								externalAgentsError.value = null;
								void fetchExternalAgents();
							}}
						>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{t("page.loadFailed", { error: externalAgentsError.value })}
				</Notice>
			);
		}
		if (!externalAgentsLoaded.value) return <Loading />;
		return (
			<div ref={listRef} className="flex flex-col gap-6">
				{installed.length > 0 ? (
					<Section title={t("coding.installed")}>{rows(installed, t("coding.installed"))}</Section>
				) : (
					<EmptyState icon="terminal" title={t("coding.empty")} />
				)}
				{others.length > 0 ? (
					<Section title={t("coding.notInstalled")} hint={t("coding.notInstalledHint")}>
						{rows(others, t("coding.notInstalled"))}
					</Section>
				) : null}
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-4">
			<p className="m-0 an-type-small text-ink-muted">{t("coding.intro")}</p>
			{content()}
			{resuming ? <ResumeDialog agent={resuming} onClose={() => setResuming(null)} /> : null}
			{adding ? <AddAgentDialog onClose={onAdded} /> : null}
		</div>
	);
}
