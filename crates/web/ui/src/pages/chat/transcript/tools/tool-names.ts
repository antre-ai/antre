// ── What the tools of the app do, in words ──────────────────

import { t } from "../../../../i18n";
import { isRecord } from "../../../../is-record";
import { arg, shortPath, str, type ToolCall } from "./shared";

/**
 * The key under `chat:tools.verb`, or a whole key, then the arguments that name what the call acts on: the first given
 * one wins.
 */
type ToolWords = readonly [verb: string, ...target: string[]];

const WORDS: Record<string, ToolWords> = {
	Edit: ["edit"],
	Glob: ["find"],
	Grep: ["grep"],
	MultiEdit: ["edit"],
	Read: ["read"],
	Write: ["write"],
	ask_user: ["ask", "question"],
	branch_session: ["sessionBranch", "label"],
	calc: ["calc", "expression", "expr"],
	cancel_spawn: ["agentStop"],
	checkpoint_restore: ["checkpointRestore", "id"],
	checkpoints_list: ["checkpoints", "path_contains"],
	codebase_peek: ["peek", "project_dir"],
	codebase_search: ["codeSearch", "query"],
	codebase_status: ["codeStatus"],
	create_skill: ["skillCreate", "name"],
	delete_skill: ["skillDelete", "name"],
	design_create: ["canvas:createdDesign", "title"],
	design_open: ["canvas:openedDesign"],
	design_screenshot: ["canvas:designScreenshot"],
	exec: ["run", "command"],
	exit_plan_mode: ["planSubmit"],
	firecrawl_scrape: ["fetch", "url"],
	generate_image: ["image", "prompt"],
	get_user_location: ["location"],
	git_push: ["gitPush"],
	mark_chapter: ["chapter", "title"],
	mcp_add: ["mcpAdd", "name"],
	mcp_list: ["mcpList"],
	mcp_remove: ["mcpRemove", "name"],
	mcp_resource_read: ["mcpRead", "uri"],
	mcp_resources_list: ["mcpResources", "server"],
	mcp_restart: ["mcpRestart", "name"],
	mcp_status: ["mcpStatus", "name"],
	memory_delete: ["memoryForget", "file", "text"],
	memory_forget: ["memoryForget", "query", "text"],
	memory_get: ["memoryRead"],
	memory_save: ["memorySave", "file", "content"],
	memory_search: ["memorySearch", "query"],
	nodes_describe: ["nodes", "node"],
	nodes_list: ["nodes"],
	nodes_select: ["nodeSelect", "node"],
	patch_skill: ["skillUpdate", "name"],
	pr_reply: ["prReply", "body"],
	propose_session: ["sessionPropose", "title"],
	read_skill: ["skillRead", "name"],
	sandbox_packages: ["packages", "query"],
	schedule_wakeup: ["wakeup", "reason"],
	send_document: ["sendDocument", "path"],
	send_image: ["sendImage", "path"],
	send_message: ["sendMessage", "to", "text"],
	sessions_create: ["sessionCreate", "label", "key"],
	sessions_delete: ["sessionDelete", "key"],
	sessions_history: ["sessionRead", "key"],
	sessions_list: ["sessionList", "filter"],
	sessions_search: ["sessionSearch", "query"],
	sessions_send: ["sessionSend", "key"],
	shell_output: ["taskOutput"],
	shell_stop: ["taskStop"],
	show_map: ["showMap", "label"],
	spawn_agent: ["subAgent", "task"],
	spawn_list: ["agentStatus"],
	spawn_result: ["agentResult"],
	spawn_status: ["agentStatus"],
	speak: ["speak", "text"],
	teams_member_info: ["teamsMember"],
	teams_read_message: ["teamsRead"],
	teams_search_messages: ["teamsSearch", "query"],
	terminal_read: ["terminalRead"],
	tool_search: ["toolSearch", "query", "name"],
	transcribe: ["transcribe"],
	update_channel_settings: ["channelSettings"],
	update_plan: ["plan", "explanation"],
	update_skill: ["skillUpdate", "name"],
	web_fetch: ["fetch", "url"],
	web_search: ["search", "query"],
	wrap_up: ["wrapUp"],
	write_skill_files: ["skillUpdate", "name"],
};

const MAIL: Record<string, ToolWords> = {
	list_datasets: ["mailboxes"],
	search_messages: ["mailSearch", "query"],
	get_message: ["mailRead"],
};

/** Tools that do several things: the words of each `action` or `operation`. */
const WORDS_BY_ACTION: Record<string, Record<string, ToolWords>> = {
	browser: {
		navigate: ["pageOpen", "url"],
		screenshot: ["pageShot"],
		snapshot: ["pageRead"],
		click: ["pageClick"],
		type: ["pageType", "text"],
		scroll: ["pageScroll"],
		evaluate: ["pageScript"],
		wait: ["pageWait", "selector"],
		get_url: ["pageRead"],
		get_title: ["pageRead"],
		back: ["pageBack"],
		forward: ["pageForward"],
		refresh: ["pageReload"],
		close: ["browserClose"],
	},
	caldav: {
		list_calendars: ["calendarRead"],
		list_events: ["calendarRead", "calendar"],
		create_event: ["calendarAdd", "summary"],
		update_event: ["calendarUpdate", "summary", "event_href"],
		delete_event: ["calendarDelete", "summary", "event_href"],
	},
	connectors: {
		list_datasets: ["datasetList"],
		search_items: ["datasetSearch", "text"],
		get_item: ["datasetRead"],
	},
	cron: {
		status: ["jobList"],
		list: ["jobList"],
		add: ["jobAdd", "job.name"],
		update: ["jobUpdate", "patch.name", "id"],
		remove: ["jobRemove", "id"],
		run: ["jobRun", "id"],
		runs: ["jobRuns", "id"],
	},
	desktop: {
		list_windows: ["windowList"],
		screenshot: ["windowShot"],
		click: ["windowClick"],
		scroll: ["windowScroll"],
		type: ["windowType"],
		key: ["windowKey", "key"],
	},
	emulator: {
		list: ["emulatorList"],
		screenshot: ["emulatorShot"],
		boot: ["emulatorBoot", "device"],
		shutdown: ["emulatorStop", "device"],
		install: ["emulatorInstall", "path"],
		launch: ["emulatorLaunch", "app"],
		open_url: ["emulatorUrl", "url"],
		tap: ["emulatorTap"],
		swipe: ["emulatorSwipe"],
		type: ["emulatorType"],
		key: ["emulatorKey", "key"],
	},
	gmail_connector: MAIL,
	himalaya_connector: MAIL,
	home_assistant: {
		list_entities: ["homeRead", "domain", "entity_id_prefix"],
		get_state: ["homeRead", "entity_id"],
		get_history: ["homeRead", "entity_id"],
		get_config: ["homeRead"],
		get_services: ["homeRead"],
		health_check: ["homeRead"],
		turn_on: ["homeOn", "entity_id"],
		turn_off: ["homeOff", "entity_id"],
		toggle: ["homeToggle", "entity_id"],
		call_service: ["homeService"],
		fire_event: ["homeEvent", "event_type"],
	},
	process: {
		start: ["terminalRun", "command"],
		poll: ["terminalOutput", "session_name"],
		send_keys: ["terminalType", "session_name"],
		paste: ["terminalType", "session_name"],
		kill: ["terminalClose", "session_name"],
		list: ["terminalList"],
	},
	session_state: {
		get: ["noteRead", "key"],
		list: ["noteRead", "namespace"],
		set: ["noteSave", "key"],
		delete: ["noteDelete", "key"],
		clear: ["noteClear", "namespace"],
	},
	task_list: {
		create: ["chat:tools.addedTask", "subject"],
		update: ["chat:tools.updatedTask", "subject"],
		claim: ["chat:tools.tasks"],
		get: ["chat:tools.tasks"],
		list: ["chat:tools.tasks"],
		list_lists: ["chat:tools.tasks"],
	},
	teams_edit_message: { edit: ["teamsEdit", "text"], delete: ["teamsDelete"] },
	teams_pin_message: { pin: ["teamsPin"], unpin: ["teamsUnpin"], list: ["teamsPinned"] },
	voice_call: {
		initiate_call: ["call", "to"],
		end_call: ["callEnd"],
		get_status: ["callStatus"],
		send_dtmf: ["callKeys"],
	},
	webhook: {
		list: ["webhookRead"],
		get: ["webhookRead", "id"],
		profiles: ["webhookRead"],
		deliveries: ["webhookRead", "id"],
		create: ["webhookAdd", "name"],
		update: ["webhookUpdate", "name", "id"],
		delete: ["webhookDelete", "id"],
	},
};

/** The names come from outside: "constructor" must not find the one of every object. */
function own<T>(record: Record<string, T>, key: string): T | undefined {
	return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** The service and the thing it acts on: "lock.unlock lock.front_door". */
function homeServiceTarget(call: ToolCall): string {
	const service = [arg(call, "service_domain"), arg(call, "service")].filter(Boolean).join(".");
	const data = isRecord(call.args.data) ? str(call.args.data.entity_id) : "";
	return [service, arg(call, "entity_id") || data].filter(Boolean).join(" ");
}

function fileTarget(call: ToolCall): string {
	return shortPath(arg(call, "file_path", "path"));
}

/** What is searched, and where: "TODO in src". */
export function patternTarget(call: ToolCall): string {
	const pattern = arg(call, "pattern");
	const where = arg(call, "path");
	return where ? t("chat:tools.inPath", { pattern, path: shortPath(where) }) : pattern;
}

/** By verb, the targets that take more than one argument as it is. */
const TARGETS: Record<string, (call: ToolCall) => string> = {
	edit: fileTarget,
	find: patternTarget,
	grep: patternTarget,
	homeService: homeServiceTarget,
	read: fileTarget,
	write: fileTarget,
};

/** The first of `paths` that is given; a dot goes inside an argument. */
function firstArg(call: ToolCall, paths: string[]): string {
	for (const path of paths) {
		const value = path.split(".").reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), call.args);
		if (typeof value === "number") return String(value);
		if (str(value).trim()) return str(value).trim();
	}
	return "";
}

/**
 * Verb key and target of a tool that ships with the app. Null for one that a
 * plugin or a server brings, and for an action without words here: its raw name
 * says more than a vague sentence.
 */
export function knownTool(call: ToolCall): { verbKey: string; target: string } | null {
	const actions = own(WORDS_BY_ACTION, call.name);
	const words = actions ? own(actions, arg(call, "action", "operation")) : own(WORDS, call.name);
	if (!words) return null;
	const [verb, ...paths] = words;
	const target = own(TARGETS, verb)?.(call) ?? firstArg(call, paths);
	return { verbKey: verb.includes(":") ? verb : `chat:tools.verb.${verb}`, target: target.split("\n")[0] ?? "" };
}
