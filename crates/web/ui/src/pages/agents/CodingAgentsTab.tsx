// ── Coding agents tab ───────────────────────────────────────
//
// External agents (Claude Code, Codex, Gemini CLI, opencode, ACP agents the
// user adds): start a session on one, resume one of its earlier sessions,
// add or remove ACP agents by their launch command.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge, TextAreaField, TextField } from "../../components/forms";
import { IconButton } from "../../components/ui/IconButton";
import { confirmAction } from "../../confirm";
import { formatDateTime } from "../../format";
import { useTranslation } from "../../i18n";
import { navigate, sessionPath } from "../../router";
import {
	externalAgents,
	externalAgentsLoaded,
	fetchExternalAgents,
	infoIdentity,
	listAgentSessions,
	removeCustomAgent,
	saveCustomAgent,
	startAgentSession,
} from "../../stores/external-agents-store";
import type { ExternalAgentInfo, ExternalSessionSummary } from "../../types";
import { Modal, showToast } from "../../ui";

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

	return (
		<Modal show={true} onClose={onClose} title={t("coding.resumeTitle", { name: agent.name })}>
			<p className="text-xs text-[var(--muted)] leading-relaxed mt-0 mb-3">{t("coding.resumeIntro")}</p>
			{error ? (
				<p className="text-xs text-[var(--error)] m-0" role="alert">
					{t("coding.sessionsFailed", { error })}
				</p>
			) : sessions === null ? (
				<p className="text-xs text-[var(--muted)] m-0">{t("coding.loadingSessions")}</p>
			) : sessions.length === 0 ? (
				<p className="text-xs text-[var(--muted)] m-0">{t("coding.noSessions")}</p>
			) : (
				<ul
					className="flex flex-col gap-2 list-none p-0 m-0"
					aria-label={t("coding.resumeTitle", { name: agent.name })}
				>
					{sessions.map((summary) => (
						<li key={summary.sessionId} className="backend-card flex items-center gap-3">
							<div className="flex-1 min-w-0">
								<div className="text-sm text-[var(--text-strong)] truncate">
									{summary.title || t("coding.untitled")}
								</div>
								<div className="text-xs text-[var(--muted)] truncate font-mono">
									{[summary.cwd, formatDateTime(summary.updatedAt)].filter(Boolean).join(" · ")}
								</div>
							</div>
							<button
								type="button"
								className="provider-btn provider-btn-sm"
								disabled={busyId !== null}
								onClick={() => void resume(summary)}
							>
								{t("coding.resumeAction")}
							</button>
						</li>
					))}
				</ul>
			)}
		</Modal>
	);
}

// ── Add agent dialog ────────────────────────────────────────

function AddAgentDialog({ onClose }: { onClose: () => void }): VNode {
	const { t } = useTranslation("agents");
	const [name, setName] = useState("");
	const [command, setCommand] = useState("");
	const [args, setArgs] = useState("");
	const [saving, setSaving] = useState(false);

	async function onSubmit(event: Event): Promise<void> {
		event.preventDefault();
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
			showToast(t("coding.saveFailed", { error: errorText(err) }), "error");
		} finally {
			setSaving(false);
		}
	}

	return (
		<Modal show={true} onClose={onClose} title={t("coding.addTitle")}>
			<form onSubmit={(event) => void onSubmit(event)}>
				<p className="text-xs text-[var(--muted)] leading-relaxed mt-0 mb-3">{t("coding.addIntro")}</p>
				<TextField id="custom-agent-name" label={t("coding.name")} value={name} onInput={setName} required />
				<TextField
					id="custom-agent-command"
					label={t("coding.command")}
					value={command}
					onInput={setCommand}
					help={t("coding.commandHint")}
					monospace
					required
				/>
				<TextAreaField
					id="custom-agent-args"
					label={t("coding.args")}
					value={args}
					onInput={setArgs}
					rows={3}
					monospace
				/>
				<div className="flex gap-2 justify-end">
					<button type="button" className="provider-btn provider-btn-secondary provider-btn-sm" onClick={onClose}>
						{t("coding.cancel")}
					</button>
					<button
						type="submit"
						className="provider-btn provider-btn-sm"
						disabled={saving || !name.trim() || !command.trim()}
					>
						{t("coding.save")}
					</button>
				</div>
			</form>
		</Modal>
	);
}

// ── Agent card ──────────────────────────────────────────────

interface CodingAgentCardProps {
	agent: ExternalAgentInfo;
	onResume: (agent: ExternalAgentInfo) => void;
}

function CodingAgentCard({ agent, onResume }: CodingAgentCardProps): VNode {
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

	async function remove(): Promise<void> {
		if (!agent.agentId) return;
		const yes = await confirmAction({
			title: t("coding.removeConfirm", { name: agent.name }),
			text: t("coding.removeConfirmText"),
			confirmLabel: t("coding.remove"),
			tone: "danger",
		});
		if (!yes) return;
		try {
			await removeCustomAgent(agent.agentId);
		} catch (err) {
			showToast(t("coding.removeFailed", { error: errorText(err) }), "error");
		}
	}

	const command = agent.custom ? [agent.command, ...(agent.args || [])].filter(Boolean).join(" ") : agent.kind;

	return (
		<li className="backend-card flex flex-col gap-2" data-agent={infoIdentity(agent)}>
			<div className="flex items-center gap-2 flex-wrap">
				<span className="text-sm font-medium text-[var(--text-strong)]">{agent.name}</span>
				<Badge
					label={agent.installed ? t("coding.installed") : t("coding.notInstalled")}
					variant={agent.installed ? "configured" : "muted"}
				/>
				{agent.isAcp && <Badge label={t("coding.acp")} />}
				{agent.custom && <Badge label={t("coding.custom")} />}
			</div>
			<code className="text-xs text-[var(--muted)] break-all">{command}</code>
			{agent.installed ? (
				<div className="flex gap-2 flex-wrap">
					<button
						type="button"
						className="provider-btn provider-btn-sm"
						disabled={starting}
						onClick={() => void start()}
					>
						{t("coding.start")}
					</button>
					{agent.isAcp && (
						<button
							type="button"
							className="provider-btn provider-btn-secondary provider-btn-sm"
							onClick={() => onResume(agent)}
						>
							{t("coding.resume")}
						</button>
					)}
					{agent.custom && (
						<IconButton icon="trash" tone="danger" label={t("coding.remove")} onClick={() => void remove()} />
					)}
				</div>
			) : (
				<div className="flex items-center gap-2 flex-wrap">
					<span className="text-xs text-[var(--muted)]">{t("coding.notInstalledHint")}</span>
					{agent.custom && (
						<IconButton icon="trash" tone="danger" label={t("coding.remove")} onClick={() => void remove()} />
					)}
				</div>
			)}
		</li>
	);
}

// ── Tab ─────────────────────────────────────────────────────

export function CodingAgentsTab(): VNode {
	const { t } = useTranslation("agents");
	const [resuming, setResuming] = useState<ExternalAgentInfo | null>(null);
	const [adding, setAdding] = useState(false);

	useEffect(() => {
		void fetchExternalAgents();
	}, []);

	// Installed agents first; the server's order is kept within each group.
	const agents = [...externalAgents.value].sort((a, b) => Number(b.installed) - Number(a.installed));

	return (
		<section className="flex flex-col gap-3 max-w-[600px]" aria-label={t("coding.title")}>
			<div className="flex flex-col gap-1">
				<div className="flex items-center gap-2">
					<h3 className="text-xs font-medium text-[var(--muted)] m-0">{t("coding.title")}</h3>
					<button type="button" className="provider-btn provider-btn-sm ml-auto" onClick={() => setAdding(true)}>
						{t("coding.add")}
					</button>
				</div>
				<p className="text-xs text-[var(--muted)] leading-relaxed m-0">{t("coding.intro")}</p>
			</div>
			{externalAgentsLoaded.value && !agents.some((agent) => agent.installed) && (
				<div className="backend-card text-xs text-[var(--muted)]">{t("coding.empty")}</div>
			)}
			<ul className="flex flex-col gap-2 list-none p-0 m-0">
				{agents.map((agent) => (
					<CodingAgentCard key={infoIdentity(agent)} agent={agent} onResume={setResuming} />
				))}
			</ul>
			{resuming && <ResumeDialog agent={resuming} onClose={() => setResuming(null)} />}
			{adding && <AddAgentDialog onClose={() => setAdding(false)} />}
		</section>
	);
}
