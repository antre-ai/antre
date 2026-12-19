// A scheduled job as the fields of its form: what they start with, what is wrong, what is sent.

import { t } from "../../i18n";
import type { CronJob, CronSchedule } from "./cron-store";

type ScheduleKind = "at" | "every" | "cron";
type PayloadKind = "systemEvent" | "agentTurn";
type SessionTarget = "isolated" | "main";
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
		sessionTarget: (job.sessionTarget as SessionTarget | undefined) || "main",
		executionTarget: job.sandbox?.enabled === false ? "host" : "sandbox",
		sandboxImage: job.sandbox?.image || "",
		deleteAfterRun: !!job.deleteAfterRun,
		enabled: job.enabled,
	};
}

function keepsSchedule(draft: JobDraft, original: CronSchedule | null): original is CronSchedule {
	if (!original) return false;
	const saved = Object.entries(scheduleDraftOf(original)) as [keyof JobDraft, unknown][];
	return saved.every(([field, value]) => draft[field] === value);
}

function scheduleOf(draft: JobDraft, original: CronSchedule | null): CronSchedule {
	// The fields hold less than the schedule, the seconds of a date for one: untouched, they change nothing.
	if (keepsSchedule(draft, original)) return original;
	if (draft.scheduleKind === "at") return { kind: "at", at_ms: new Date(draft.at).getTime() };
	if (draft.scheduleKind === "every") return { kind: "every", every_ms: parseInt(draft.everySeconds, 10) * 1000 };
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
export function problemOf(draft: JobDraft, original: CronSchedule | null): DraftProblem | null {
	if (!draft.name.trim()) return { field: "name", text: t("crons:modal.nameRequired") };
	const problem = keepsSchedule(draft, original) ? null : scheduleProblem(draft);
	if (problem) return problem;
	if (!draft.message.trim()) return { field: "message", text: t("crons:modal.messageRequired") };
	return deliveryProblem(draft);
}

function payloadOf(draft: JobDraft): Record<string, unknown> {
	const text = draft.message.trim();
	if (draft.payloadKind === "systemEvent") return { kind: "systemEvent", text };
	return {
		kind: "agentTurn",
		message: text,
		deliver: draft.deliver,
		...(draft.deliver ? { channel: draft.channel, to: draft.chatId.trim() } : {}),
		...(draft.model ? { model: draft.model, accountId: draft.account || null } : {}),
	};
}

export function settingsOf(draft: JobDraft, original: CronSchedule | null): Record<string, unknown> {
	const sandboxed = draft.executionTarget === "sandbox";
	return {
		name: draft.name.trim(),
		schedule: scheduleOf(draft, original),
		payload: payloadOf(draft),
		sessionTarget: draft.sessionTarget,
		deleteAfterRun: draft.deleteAfterRun,
		enabled: draft.enabled,
		sandbox: { enabled: sandboxed, image: sandboxed ? draft.sandboxImage || null : null },
	};
}
