// What became of a call: said where it was asked, else in a toast once that place has left the page.

import { signal } from "@preact/signals";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { showToast } from "./ui";

// ── Short calls ──────────────────────────────────────────────

export interface Failures {
	/** All of them, oldest first. */
	lines: string[];
	of: (id: string) => string | undefined;
	/** Null as a new call starts. `elsewhere` is the text of the toast, when it must name what it is about. */
	set: (id: string, text: string | null, elsewhere?: string) => void;
}

/** The last failure of each row of a list. */
export function useFailures(): Failures {
	const [texts, setTexts] = useState<ReadonlyMap<string, string>>(new Map());
	const shown = useRef(true);
	useLayoutEffect(
		() => () => {
			shown.current = false;
		},
		[],
	);
	const set = (id: string, text: string | null, elsewhere = text): void => {
		if (!shown.current) {
			if (elsewhere) showToast(elsewhere, "error");
			return;
		}
		setTexts((current) => {
			const next = new Map(current);
			next.delete(id);
			return text ? next.set(id, text) : next;
		});
	};
	return { lines: [...texts.values()], of: (id) => texts.get(id), set };
}

/** The last failure of a component, and what sets it. */
export function useFailure(): [string | undefined, (text: string | null) => void] {
	const failures = useFailures();
	return [failures.of(""), (text) => failures.set("", text)];
}

// ── Long calls ───────────────────────────────────────────────

/** How a job ended. */
export interface JobEnd {
	/** What went wrong, if anything did. */
	failures?: string[];
	/** What it made, for the row to show. It stays until another one or `forget`. */
	result?: string;
	/** Says that it worked, when no row is there to show it. */
	news?: string;
}

interface JobState<Work extends string> {
	/** What is running. */
	working: Work | null;
	/** What ended last: the failures and the result are its own. */
	last: Work | null;
	failures: ReadonlyArray<string>;
	result: string | null;
}

export interface Job<Work extends string> extends JobState<Work> {
	/** Does nothing while another work of the same job runs. */
	run: (work: Work, call: () => Promise<JobEnd>) => Promise<void>;
	/** Drops how the last work ended. */
	forget: () => void;
}

const IDLE: JobState<never> = { working: null, last: null, failures: [], result: null };

const jobs = signal<ReadonlyMap<string, JobState<string>>>(new Map());
/** How many components show each job. */
const watchers = new Map<string, number>();

function setJob(id: string, job: JobState<string> | null): void {
	const next = new Map(jobs.value);
	if (job) next.set(id, job);
	else next.delete(id);
	jobs.value = next;
}

function forget(id: string): void {
	const job = jobs.value.get(id);
	if (job && !job.working) setJob(id, null);
}

async function runJob(id: string, work: string, call: () => Promise<JobEnd>): Promise<void> {
	const before = jobs.value.get(id) ?? IDLE;
	if (before.working) return;
	setJob(id, { working: work, last: null, failures: [], result: before.result });
	let end: JobEnd;
	try {
		end = await call();
	} catch (cause) {
		end = { failures: [cause instanceof Error ? cause.message : String(cause)] };
	}
	const { failures = [], result = before.result, news } = end;
	setJob(id, failures.length || result ? { working: null, last: work, failures, result } : null);
	if (watchers.has(id)) return;
	if (failures.length) showToast(failures[0], "error");
	else if (news) showToast(news, "success");
}

/**
 * A call that can outlast the row or the page that started it, such as a download.
 * The row finds it again when it comes back: still running, or how it ended.
 */
export function useJob<Work extends string>(id: string): Job<Work> {
	useLayoutEffect(() => {
		watchers.set(id, (watchers.get(id) ?? 0) + 1);
		return () => {
			const left = (watchers.get(id) ?? 1) - 1;
			if (left) {
				watchers.set(id, left);
				return;
			}
			watchers.delete(id);
			// It was on screen until now.
			forget(id);
		};
	}, [id]);
	const state = (jobs.value.get(id) as JobState<Work> | undefined) ?? IDLE;
	return { ...state, run: (work, call) => runJob(id, work, call), forget: () => forget(id) };
}
