// ── Web questions (mirror of crates/gateway/src/web_questions/types.rs) ──

export type ElicitationFieldType = "string" | "number" | "integer" | "boolean" | "array";

export interface ElicitationEnumOption {
	const: string;
	title?: string;
}

export interface ElicitationField {
	type: ElicitationFieldType;
	title?: string;
	description?: string;
	format?: string;
	minLength?: number;
	maxLength?: number;
	minimum?: number;
	maximum?: number;
	enum?: string[];
	enumNames?: string[];
	oneOf?: ElicitationEnumOption[];
	items?: { enum?: string[]; anyOf?: ElicitationEnumOption[] };
	minItems?: number;
	maxItems?: number;
	default?: unknown;
}

export interface ElicitationSchema {
	type?: string;
	properties: Record<string, ElicitationField>;
	required?: string[];
}

interface WebQuestionBase {
	id: string;
	/** Absent for an MCP elicitation outside any session. */
	sessionKey?: string;
	/** Unix epoch ms when the asker stops waiting. */
	expiresAtMs: number;
}

export interface AskQuestion extends WebQuestionBase {
	kind: "ask";
	question: string;
	options: string[];
	allowFreeText: boolean;
}

export interface ElicitationQuestion extends WebQuestionBase {
	kind: "elicitation";
	server: string;
	message: string;
	schema: ElicitationSchema;
}

export type WebQuestion = AskQuestion | ElicitationQuestion;

export type QuestionReply =
	| { type: "choice"; index: number }
	| { type: "text"; text: string }
	| { type: "form"; content: Record<string, unknown> }
	| { type: "decline" }
	| { type: "cancel" };

export type QuestionOutcome = "answered" | "declined" | "cancelled" | "timed_out";

export interface QuestionResolvedPayload {
	id: string;
	sessionKey?: string;
	outcome: QuestionOutcome;
}

/** The `ask_user` tool's result, as persisted with the tool call. */
export type UserAnswer =
	| { status: "chose"; option_index: number; answer: string }
	| { status: "answered"; answer: string }
	| { status: "cancelled" }
	| { status: "timed_out" };
