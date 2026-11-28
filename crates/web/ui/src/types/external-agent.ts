/** External chat agent discovered by the gateway. */
export interface ExternalAgentInfo {
	kind: string;
	name: string;
	installed: boolean;
	isAcp: boolean;
	version?: string | null;
	/** Set for ACP agents the user added; their `kind` is the generic `acp`. */
	agentId?: string;
	custom?: boolean;
	command?: string;
	args?: string[];
}

/** A past agent session that can be resumed, as the agent lists it. */
export interface ExternalSessionSummary {
	sessionId: string;
	title?: string | null;
	cwd?: string | null;
	updatedAt?: string | null;
}
