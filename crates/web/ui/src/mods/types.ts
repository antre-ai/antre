// ── Mods API and view types ─────────────────────────────────
//
// Mirrors `crates/mods/src/view.rs`, `ui.rs` and the `ModInfo` the gateway
// returns. Views are validated by the daemon; `isNode` re-checks the shape
// here so a node the page does not know renders as an attributed placeholder.

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";
export type Emphasis = "normal" | "strong" | "muted";

interface Keyed {
	key?: string | null;
}

export type ViewNode =
	| (Keyed & { type: "stack" | "row"; children: ViewNode[] })
	| (Keyed & { type: "section"; title: string; collapsible?: boolean; children: ViewNode[] })
	| (Keyed & { type: "divider" })
	| (Keyed & { type: "text"; text: string; tone?: Tone; emphasis?: Emphasis })
	| (Keyed & { type: "markdown"; text: string })
	| (Keyed & { type: "code"; code: string; language?: string | null })
	| (Keyed & { type: "badge"; text: string; tone?: Tone })
	| (Keyed & { type: "progress"; value: number; label?: string | null })
	| (Keyed & { type: "keyValue"; items: { label: string; value: string }[] })
	| (Keyed & { type: "list"; items: ViewNode[] })
	| (Keyed & { type: "table"; columns: { key: string; label: string }[]; rows: Record<string, string>[] })
	| (Keyed & { type: "image"; src: string; alt: string })
	| (Keyed & { type: "empty"; text: string })
	| (Keyed & { type: "button"; label: string; action: string; tone?: Tone })
	| (Keyed & {
			type: "textField";
			name: string;
			label: string;
			value?: string;
			placeholder?: string | null;
			multiline?: boolean;
	  })
	| (Keyed & { type: "toggle"; name: string; label: string; value?: boolean; action?: string | null })
	| (Keyed & {
			type: "select";
			name: string;
			label: string;
			options: { value: string; label: string }[];
			value?: string | null;
			action?: string | null;
	  })
	| (Keyed & { type: "form"; children: ViewNode[]; submit: { label: string; action: string } })
	| (Keyed & { type: "link"; text: string; href: string })
	| (Keyed & { type: "commandLink"; text: string; command: string })
	| { type: "unsupported"; original: string };

export const KNOWN_NODE_TYPES = new Set<string>([
	"stack",
	"row",
	"section",
	"divider",
	"text",
	"markdown",
	"code",
	"badge",
	"progress",
	"keyValue",
	"list",
	"table",
	"image",
	"empty",
	"button",
	"textField",
	"toggle",
	"select",
	"form",
	"link",
	"commandLink",
	"unsupported",
]);

export function isNode(value: unknown): value is ViewNode {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as { type?: unknown }).type === "string" &&
		KNOWN_NODE_TYPES.has((value as { type: string }).type)
	);
}

export type Effect =
	| { type: "toast"; text: string; tone?: Tone }
	| { type: "openPanel"; panel: string }
	| { type: "refresh"; surface?: string | null };

export interface Reaction {
	view?: ViewNode | null;
	effects?: Effect[];
}

export interface UiEventPayload {
	action: string;
	value?: unknown;
	form?: Record<string, unknown>;
}

export type PanelIcon =
	| "puzzle"
	| "activity"
	| "book"
	| "box"
	| "branch"
	| "chat"
	| "clock"
	| "file"
	| "folder"
	| "globe"
	| "graph"
	| "layers"
	| "list"
	| "server"
	| "shield"
	| "spark"
	| "star"
	| "terminal";

export interface PanelDecl {
	id: string;
	title: string;
	icon: PanelIcon;
}

export interface StatusDecl {
	id: string;
	text: string;
	tooltip: string | null;
	command: string | null;
	dynamic: boolean;
	priority: number;
}

export interface CommandDecl {
	id: string;
	title: string;
	keywords: string[];
}

export interface ModUi {
	id: string;
	name: string;
	panels: PanelDecl[];
	status: StatusDecl[];
	commands: CommandDecl[];
	hasSettings: boolean;
}

export type Risk = "low" | "medium" | "high" | "critical";

export interface CapabilityView {
	capability: string;
	risk: Risk;
	description: string;
}

export type ConsentState = { state: "granted" } | { state: "pending"; consent_hash: string; missing: string[] };

export interface DependencyView {
	id: string;
	requirement: string;
	problem: { problem: "missing" | "wrong_version" | "disabled"; installed?: string } | null;
}

export interface PendingUpdateView {
	version: string;
	consentHash: string;
	capabilities: CapabilityView[];
	missing: CapabilityView[];
}

export type TrustTier = "core" | "verified" | "registry" | "unlisted" | "local";

export interface ModSourceView {
	kind: "local_path" | "registry";
	path?: string;
	registry?: string;
}

export interface SignatureView {
	scheme: "sigstore" | "minisign";
	identity: string;
	logIndex?: number | null;
}

export interface ModInfo {
	id: string;
	version: string;
	name: string;
	description: string;
	enabled: boolean;
	loaded: boolean;
	source: ModSourceView;
	trust?: TrustTier;
	signature?: SignatureView | null;
	contentHash: string;
	sdk: "0.1" | "0.2" | null;
	capabilities: CapabilityView[];
	denied: CapabilityView[];
	consent: ConsentState;
	grantedBy: "interactive" | "migrated" | null;
	pendingUpdate: PendingUpdateView | null;
	contributions: string[];
	tools: string[];
	ui: { panels: number; status: number; commands: number; settings: number };
	dependencies: DependencyView[];
	skipped: string[];
	/** The same parts as `skipped`, as codes. */
	skippedParts?: SkippedPart[];
	error: string | null;
	/** When `error` only says that a mod it depends on went away. */
	stoppedBy?: StoppedBy;
}

export interface StoppedBy {
	id: string;
	reason: "disabled" | "revoked" | "uninstalled";
}

export interface SkippedPart {
	part: "tools" | "hookEvents" | "panels" | "statusItems" | "commands" | "settings" | "toasts";
	hook?: string;
}

export type SettingField =
	| {
			key: string;
			label: string;
			description: string;
			type: "string";
			default: string;
			placeholder: string | null;
			multiline: boolean;
	  }
	| {
			key: string;
			label: string;
			description: string;
			type: "number";
			default: number | null;
			min: number | null;
			max: number | null;
	  }
	| { key: string; label: string; description: string; type: "boolean"; default: boolean }
	| {
			key: string;
			label: string;
			description: string;
			type: "select";
			default: string | null;
			options: { value: string; label: string }[];
	  };

export interface SettingsView {
	id: string;
	fields: SettingField[];
	values: Record<string, unknown>;
}
