// A scheduled job as the fields of its form: what they start with, what is wrong, what is sent.

import { t } from "../../i18n";
import type { CronJob, CronPayload, CronSchedule, NamedSession } from "./cron-store";

type ScheduleKind = "at" | "every" | "cron";
type PayloadKind = "systemEvent" | "agentTurn";
/** `named` is the session the job already has: the form gives no other name. */
type SessionTarget = "isolated" | "main" | "named";
type ExecutionTarget = "sandbox" | "host";

export interface JobDraft {
	name: string;
	scheduleKind: ScheduleKind;
	/** In the time zone of the browser. */
	at: string;
	everySeconds: string;
	cron: string;
	timezone: string;
	payloadKind: PayloadKind;
	message: string;
	model: string;
	account: string;
	deliver: boolean;
	channel: string;
	chatId: string;
	sessionTarget: SessionTarget;
	executionTarget: ExecutionTarget;
	sandboxImage: string;
	deleteAfterRun: boolean;
	enabled: boolean;
}

/** The fields that can be wrong. */
export type DraftField = "name" | ScheduleKind | "tz" | "message" | "channel" | "chatId";

export interface DraftProblem {
	field: DraftField;
	text: string;
}

export const NEW_JOB: JobDraft = {
	name: "",
	scheduleKind: "cron",
	at: "",
	everySeconds: "",
	cron: "",
	timezone: "",
	payloadKind: "systemEvent",
	message: "",
	model: "",
	account: "",
	deliver: false,
	channel: "",
	chatId: "",
	sessionTarget: "main",
	executionTarget: "sandbox",
	sandboxImage: "",
	deleteAfterRun: false,
	enabled: true,
};

export function browserTimezone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** What a `datetime-local` field holds for that moment: "2026-12-24T19:00". */
function localDateTime(milliseconds: number): string {
	const offset = new Date(milliseconds).getTimezoneOffset() * 60_000;
	return new Date(milliseconds - offset).toISOString().slice(0, 16);
}

/** The session that an agent or the CLI named for this job. */
export function namedSessionOf(job: CronJob | null): NamedSession | null {
	return typeof job?.sessionTarget === "object" ? job.sessionTarget : null;
}

function sessionTargetOf(job: CronJob): SessionTarget {
	if (typeof job.sessionTarget === "object") return "named";
	return job.sessionTarget || "main";
}

function scheduleDraftOf(schedule: CronSchedule): Partial<JobDraft> {
	if (schedule.kind === "at") return { scheduleKind: "at", at: localDateTime(schedule.at_ms ?? 0) };
	if (schedule.kind === "every") {
		return { scheduleKind: "every", everySeconds: String(Math.round((schedule.every_ms ?? 0) / 1000)) };
	}
	return { scheduleKind: "cron", cron: schedule.expr || "", timezone: schedule.tz || "" };
}

export function draftOf(job: CronJob): JobDraft {
	const { schedule, payload } = job;
	const isTurn = payload.kind === "agentTurn";
	return {
		...NEW_JOB,
		...scheduleDraftOf(schedule),
		name: job.name,
		payloadKind: payload.kind as PayloadKind,
		message: payload.text || payload.message || "",
		model: isTurn ? payload.model || "" : "",
		// A deleted account counts as Automatic, so saving clears it.
		account: isTurn && !job.accountRemovedLabel ? payload.accountId || "" : "",
		deliver: payload.deliver === true,
		channel: payload.channel || "",
		chatId: payload.to || "",
		sessionTarget: sessionTargetOf(job),
		executionTarget: job.sandbox?.enabled === false ? "host" : "sandbox",
		sandboxImage: job.sandbox?.image || "",
		deleteAfterRun: !!job.deleteAfterRun,
		enabled: job.enabled,
	};
}

function keepsSchedule(draft: JobDraft, original: CronJob | null): boolean {
	if (!original) return false;
	const saved = Object.entries(scheduleDraftOf(original.schedule)) as [keyof JobDraft, unknown][];
	return saved.every(([field, value]) => draft[field] === value);
}

function scheduleOf(draft: JobDraft, original: CronJob | null): CronSchedule {
	// The fields hold less than the schedule, the seconds of a date for one: untouched, they change nothing.
	if (original && keepsSchedule(draft, original)) return original.schedule;
	if (draft.scheduleKind === "at") return { kind: "at", at_ms: new Date(draft.at).getTime() };
	if (draft.scheduleKind === "every") {
		const every_ms = parseInt(draft.everySeconds, 10) * 1000;
		return { kind: "every", every_ms, anchor_ms: original?.schedule.anchor_ms };
	}
	const tz = draft.timezone.trim();
	return { kind: "cron", expr: draft.cron.trim(), ...(tz ? { tz } : {}) };
}

function isTimezone(name: string): boolean {
	try {
		return !!new Intl.DateTimeFormat("en", { timeZone: name });
	} catch {
		return false;
	}
}

/** "@daily", or five fields; the server also takes seconds and years. */
const CRON_SHAPE = /^(@\w+|\S+(\s+\S+){4,6})$/;

function scheduleProblem(draft: JobDraft): DraftProblem | null {
	if (draft.scheduleKind === "at") {
		const at = new Date(draft.at).getTime();
		if (Number.isNaN(at)) return { field: "at", text: t("crons:modal.atRequired") };
		// The server takes a past date, and never runs the job.
		return at > Date.now() ? null : { field: "at", text: t("crons:modal.atPast") };
	}
	if (draft.scheduleKind === "every") {
		return parseInt(draft.everySeconds, 10) > 0 ? null : { field: "every", text: t("crons:modal.everyRequired") };
	}
	const expr = draft.cron.trim();
	if (!expr) return { field: "cron", text: t("crons:modal.cronRequired") };
	if (!CRON_SHAPE.test(expr)) return { field: "cron", text: t("crons:modal.cronWrong") };
	const tz = draft.timezone.trim();
	return !tz || isTimezone(tz) ? null : { field: "tz", text: t("crons:modal.tzWrong") };
}

function deliveryProblem(draft: JobDraft): DraftProblem | null {
	if (draft.payloadKind !== "agentTurn" || !draft.deliver) return null;
	if (!draft.channel) return { field: "channel", text: t("crons:jobs.channelRequired") };
	return draft.chatId.trim() ? null : { field: "chatId", text: t("crons:jobs.chatIdRequired") };
}

/** The first wrong field, in the order of the form. */
export function problemOf(draft: JobDraft, original: CronJob | null): DraftProblem | null {
	if (!draft.name.trim()) return { field: "name", text: t("crons:modal.nameRequired") };
	const problem = keepsSchedule(draft, original) ? null : scheduleProblem(draft);
	if (problem) return problem;
	if (!draft.message.trim()) return { field: "message", text: t("crons:modal.messageRequired") };
	return deliveryProblem(draft);
}

function payloadOf(draft: JobDraft, original: CronJob | null): CronPayload {
	const text = draft.message.trim();
	if (draft.payloadKind === "systemEvent") return { kind: "systemEvent", text };
	return {
		...(original?.payload.kind === "agentTurn" ? original.payload : {}),
		kind: "agentTurn",
		message: text,
		deliver: draft.deliver,
		channel: draft.channel || undefined,
		to: draft.chatId.trim() || undefined,
		model: draft.model || undefined,
		accountId: draft.account || null,
	};
}

/**
 * What `cron.add` and `cron.update` take. An update replaces the payload and the sandbox whole, so what
 * the form does not show (the agent, the time limit, the allowed tools) goes out as it came.
 */
export function settingsOf(draft: JobDraft, original: CronJob | null): Omit<CronJob, "id"> {
	return {
		name: draft.name.trim(),
		schedule: scheduleOf(draft, original),
		payload: payloadOf(draft, original),
		sessionTarget: draft.sessionTarget === "named" ? (namedSessionOf(original) ?? "isolated") : draft.sessionTarget,
		deleteAfterRun: draft.deleteAfterRun,
		enabled: draft.enabled,
		sandbox: {
			...original?.sandbox,
			enabled: draft.executionTarget === "sandbox",
			image: draft.sandboxImage || null,
		},
	};
}
