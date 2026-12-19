// What the server says about agents, sub-agents and modes.

export interface AgentPersona {
	id: string;
	name: string;
	emoji?: string;
	theme?: string;
	is_default?: boolean;
	workspace_prompt_files?: WorkspacePromptFile[];
}

export interface WorkspacePromptFile {
	name?: string;
	source?: string;
	truncated?: boolean;
	original_chars?: number;
	limit_chars?: number;
	truncated_chars?: number;
}

export interface ConfigPreset {
	id: string;
	name: string;
	emoji?: string;
	theme?: string;
	description?: string;
	model?: string;
	account?: string | null;
	compaction_model?: string | null;
	compaction_account?: string | null;
	compaction_instructions?: string | null;
	system_prompt_suffix?: string;
	toml?: string;
	provenance?: "built_in" | "user_override" | "custom";
	deletable?: boolean;
	toml_backed?: boolean;
	tools_allow?: string[];
	tools_deny?: string[];
	delegate_only?: boolean;
}

export interface ModePreset {
	id: string;
	name: string;
	description: string;
	prompt: string;
	builtIn: boolean;
}

/** The settings of a sub-agent file that have a field in the form. */
export interface PresetFields {
	model?: string | null;
	account?: string | null;
	compaction_model?: string | null;
	compaction_account?: string | null;
	compaction_instructions?: string | null;
	mcp?: { mode: string; servers?: string[] };
	sandbox?: { mode?: string | null };
	skills?: { allow?: string[] | null; deny?: string[] | null };
}
