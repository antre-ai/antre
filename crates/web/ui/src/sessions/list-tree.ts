// ── Session list arrangement ────────────────────────────────
//
// Sessions outside pins and custom groups are shown by agent, then by
// project, then by date. A level with a single value is left out, so a user
// with one agent and no projects sees date headings only.

export type DateBucket = "today" | "yesterday" | "week" | "older";

const BUCKETS: DateBucket[] = ["today", "yesterday", "week", "older"];

export interface ArrangeableSession {
	key: string;
	updatedAt: number;
	projectId: string;
}

export interface BucketNode<T> {
	bucket: DateBucket;
	sessions: T[];
}

export interface ProjectNode<T> {
	/** Project id, or `""` for sessions without a project. */
	id: string;
	buckets: BucketNode<T>[];
	count: number;
}

export interface AgentNode<T> {
	id: string;
	projects: ProjectNode<T>[];
	count: number;
}

export interface Arrangement<T> {
	agents: AgentNode<T>[];
	/** More than one agent has sessions: show agent headings. */
	byAgent: boolean;
	/** Some session belongs to a project: show project headings. */
	byProject: boolean;
}

function dayStart(nowMs: number, daysBack: number): number {
	const now = new Date(nowMs);
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack).getTime();
}

export function dateBucket(updatedAt: number, nowMs: number): DateBucket {
	if (updatedAt >= dayStart(nowMs, 0)) return "today";
	if (updatedAt >= dayStart(nowMs, 1)) return "yesterday";
	if (updatedAt >= dayStart(nowMs, 6)) return "week";
	return "older";
}

function byBucket<T extends ArrangeableSession>(sessions: T[], nowMs: number): BucketNode<T>[] {
	return BUCKETS.map((bucket) => ({
		bucket,
		sessions: sessions.filter((session) => dateBucket(session.updatedAt, nowMs) === bucket),
	})).filter((node) => node.sessions.length > 0);
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const key = keyOf(item);
		const list = groups.get(key);
		if (list) list.push(item);
		else groups.set(key, [item]);
	}
	return groups;
}

/**
 * Arrange `sessions` (already in display order, newest first) by agent,
 * project and date. `agentOf` gives a session's agent id; `agentOrder` and
 * `projectOrder` sort the headings.
 */
export function arrangeSessions<T extends ArrangeableSession>(
	sessions: T[],
	options: {
		nowMs: number;
		agentOf: (session: T) => string;
		agentOrder: (a: string, b: string) => number;
		projectOrder: (a: string, b: string) => number;
	},
): Arrangement<T> {
	const agents = [...groupBy(sessions, options.agentOf)]
		.sort(([a], [b]) => options.agentOrder(a, b))
		.map(([id, members]) => ({
			id,
			count: members.length,
			projects: [...groupBy(members, (session) => session.projectId || "")]
				.sort(([a], [b]) => {
					if (!(a && b)) return a ? -1 : b ? 1 : 0;
					return options.projectOrder(a, b);
				})
				.map(([projectId, inProject]) => ({
					id: projectId,
					count: inProject.length,
					buckets: byBucket(inProject, options.nowMs),
				})),
		}));
	return {
		agents,
		byAgent: agents.length > 1,
		byProject: sessions.some((session) => !!session.projectId),
	};
}
