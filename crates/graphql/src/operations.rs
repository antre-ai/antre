//! The operation behind each field of the schema.
//!
//! `access` refuses a field that is missing here, and a test fails for it.

/// What a field of an operation type gives access to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Operation {
    /// Groups the operations of this type. Open to every caller: it holds no data.
    Namespace(&'static str),
    /// Same access as this RPC method.
    Method(&'static str),
    /// Same access as this gateway event.
    Event(&'static str),
}

/// Stands for every event. Each one is checked again before it is sent.
pub const ALL_EVENTS: &str = "*";

use Operation::{Event, Method, Namespace};

type Fields = &'static [(&'static str, Operation)];

const OPERATIONS: &[(&str, Fields)] = &[
    ("QueryRoot", &[
        ("health", Method("health")),
        ("status", Method("status")),
        ("system", Namespace("SystemQuery")),
        ("node", Namespace("NodeQuery")),
        ("chat", Namespace("ChatQuery")),
        ("sessions", Namespace("SessionQuery")),
        ("channels", Namespace("ChannelQuery")),
        ("config", Namespace("ConfigQuery")),
        ("cron", Namespace("CronQuery")),
        ("heartbeat", Namespace("HeartbeatQuery")),
        ("logs", Namespace("LogsQuery")),
        ("tts", Namespace("TtsQuery")),
        ("stt", Namespace("SttQuery")),
        ("voice", Namespace("VoiceQuery")),
        ("skills", Namespace("SkillsQuery")),
        ("models", Namespace("ModelQuery")),
        ("providers", Namespace("ProviderQuery")),
        ("mcp", Namespace("McpQuery")),
        ("usage", Namespace("UsageQuery")),
        ("execApprovals", Namespace("ExecApprovalQuery")),
        ("projects", Namespace("ProjectQuery")),
        ("memory", Namespace("MemoryQuery")),
        ("hooks", Namespace("HooksQuery")),
        ("agents", Namespace("AgentQuery")),
        ("device", Namespace("DeviceQuery")),
    ]),
    ("SystemQuery", &[
        ("presence", Method("system-presence")),
        ("lastHeartbeat", Method("last-heartbeat")),
    ]),
    ("NodeQuery", &[
        ("list", Method("node.list")),
        ("describe", Method("node.describe")),
        ("pairRequests", Method("node.pair.list")),
    ]),
    ("ChatQuery", &[
        ("history", Method("chat.history")),
        ("context", Method("chat.context")),
        ("rawPrompt", Method("chat.raw_prompt")),
        ("fullContext", Method("chat.full_context")),
    ]),
    ("SessionQuery", &[
        ("list", Method("sessions.list")),
        ("preview", Method("sessions.preview")),
        ("search", Method("sessions.search")),
        ("resolve", Method("sessions.resolve")),
        ("branches", Method("sessions.branches")),
        ("shares", Method("sessions.share.list")),
        // No RPC method of its own: the session rows say which session is running.
        ("active", Method("sessions.rows")),
    ]),
    ("ChannelQuery", &[
        ("status", Method("channels.status")),
        ("list", Method("channels.list")),
        ("senders", Method("channels.senders.list")),
    ]),
    ("ConfigQuery", &[
        ("get", Method("config.get")),
        ("schema", Method("config.schema")),
    ]),
    ("CronQuery", &[
        ("list", Method("cron.list")),
        ("status", Method("cron.status")),
        ("runs", Method("cron.runs")),
    ]),
    ("HeartbeatQuery", &[
        ("status", Method("heartbeat.status")),
        ("runs", Method("heartbeat.runs")),
    ]),
    ("LogsQuery", &[
        ("tail", Method("logs.tail")),
        ("list", Method("logs.list")),
        ("status", Method("logs.status")),
    ]),
    ("TtsQuery", &[
        ("status", Method("tts.status")),
        ("providers", Method("tts.providers")),
        ("generatePhrase", Method("tts.generate_phrase")),
    ]),
    ("SttQuery", &[
        ("status", Method("stt.status")),
        ("providers", Method("stt.providers")),
    ]),
    ("VoiceQuery", &[
        ("config", Method("voice.config.get")),
        ("providers", Method("voice.providers.all")),
        ("elevenlabsCatalog", Method("voice.elevenlabs.catalog")),
        (
            "voxtralRequirements",
            Method("voice.config.voxtral_requirements"),
        ),
    ]),
    ("SkillsQuery", &[
        ("list", Method("skills.list")),
        ("status", Method("skills.status")),
        // RPC keeps `skills.bins` for nodes. The skill list names the same programs.
        ("bins", Method("skills.list")),
        ("repos", Method("skills.repos.list")),
        ("detail", Method("skills.skill.detail")),
        ("securityStatus", Method("skills.security.status")),
        ("securityScan", Method("skills.security.scan")),
    ]),
    ("ModelQuery", &[
        ("list", Method("models.list")),
        ("listAll", Method("models.list_all")),
    ]),
    ("ProviderQuery", &[
        ("available", Method("providers.available")),
        ("oauthStatus", Method("providers.oauth.status")),
        ("local", Namespace("LocalLlmQuery")),
    ]),
    ("LocalLlmQuery", &[
        ("systemInfo", Method("providers.local.system_info")),
        ("models", Method("providers.local.models")),
        ("status", Method("providers.local.status")),
        ("searchHf", Method("providers.local.search_hf")),
    ]),
    ("McpQuery", &[
        ("list", Method("mcp.list")),
        ("status", Method("mcp.status")),
        ("tools", Method("mcp.tools")),
    ]),
    ("UsageQuery", &[
        ("status", Method("usage.status")),
        ("cost", Method("usage.cost")),
    ]),
    ("ExecApprovalQuery", &[
        ("get", Method("exec.approvals.get")),
        ("nodeConfig", Method("exec.approvals.node.get")),
    ]),
    ("ProjectQuery", &[
        ("list", Method("projects.list")),
        ("get", Method("projects.get")),
        ("context", Method("projects.context")),
        ("completePath", Method("projects.complete_path")),
    ]),
    ("MemoryQuery", &[
        ("status", Method("memory.status")),
        ("config", Method("memory.config.get")),
        ("qmdStatus", Method("memory.qmd.status")),
    ]),
    ("HooksQuery", &[("list", Method("hooks.list"))]),
    ("AgentQuery", &[
        ("list", Method("agents.list")),
        ("identity", Method("agent.identity.get")),
    ]),
    ("DeviceQuery", &[(
        "pairRequests",
        Method("device.pair.list"),
    )]),
    ("MutationRoot", &[
        ("system", Namespace("SystemMutation")),
        ("node", Namespace("NodeMutation")),
        ("device", Namespace("DeviceMutation")),
        ("chat", Namespace("ChatMutation")),
        ("sessions", Namespace("SessionMutation")),
        ("channels", Namespace("ChannelMutation")),
        ("config", Namespace("ConfigMutation")),
        ("cron", Namespace("CronMutation")),
        ("heartbeat", Namespace("HeartbeatMutation")),
        ("tts", Namespace("TtsMutation")),
        ("stt", Namespace("SttMutation")),
        ("voice", Namespace("VoiceMutation")),
        ("skills", Namespace("SkillsMutation")),
        ("models", Namespace("ModelMutation")),
        ("providers", Namespace("ProviderMutation")),
        ("mcp", Namespace("McpMutation")),
        ("projects", Namespace("ProjectMutation")),
        ("execApprovals", Namespace("ExecApprovalMutation")),
        ("logs", Namespace("LogsMutation")),
        ("memory", Namespace("MemoryMutation")),
        ("hooks", Namespace("HooksMutation")),
        ("agents", Namespace("AgentMutation")),
        ("browser", Namespace("BrowserMutation")),
    ]),
    ("SystemMutation", &[
        ("event", Method("system-event")),
        ("setHeartbeats", Method("set-heartbeats")),
    ]),
    ("NodeMutation", &[
        ("invoke", Method("node.invoke")),
        ("rename", Method("node.rename")),
        ("pairRequest", Method("node.pair.request")),
        ("pairApprove", Method("node.pair.approve")),
        ("pairReject", Method("node.pair.reject")),
        ("pairVerify", Method("node.pair.verify")),
    ]),
    ("DeviceMutation", &[
        ("pairApprove", Method("device.pair.approve")),
        ("pairReject", Method("device.pair.reject")),
        ("tokenRotate", Method("device.token.rotate")),
        ("tokenRevoke", Method("device.token.revoke")),
    ]),
    ("ChatMutation", &[
        ("send", Method("chat.send")),
        ("abort", Method("chat.abort")),
        ("cancelQueued", Method("chat.cancel_queued")),
        ("clear", Method("chat.clear")),
        ("compact", Method("chat.compact")),
        ("inject", Method("chat.inject")),
    ]),
    ("SessionMutation", &[
        ("switch", Method("sessions.switch")),
        ("fork", Method("sessions.fork")),
        ("patch", Method("sessions.patch")),
        ("reset", Method("sessions.reset")),
        ("delete", Method("sessions.delete")),
        ("clearAll", Method("sessions.clear_all")),
        ("compact", Method("sessions.compact")),
        ("shareCreate", Method("sessions.share.create")),
        ("shareRevoke", Method("sessions.share.revoke")),
    ]),
    ("ChannelMutation", &[
        ("add", Method("channels.add")),
        ("remove", Method("channels.remove")),
        ("update", Method("channels.update")),
        ("logout", Method("channels.logout")),
        ("approveSender", Method("channels.senders.approve")),
        ("denySender", Method("channels.senders.deny")),
    ]),
    ("ConfigMutation", &[
        ("set", Method("config.set")),
        ("apply", Method("config.apply")),
        ("patch", Method("config.patch")),
    ]),
    ("CronMutation", &[
        ("add", Method("cron.add")),
        ("update", Method("cron.update")),
        ("remove", Method("cron.remove")),
        ("run", Method("cron.run")),
    ]),
    ("HeartbeatMutation", &[
        ("update", Method("heartbeat.update")),
        ("run", Method("heartbeat.run")),
    ]),
    ("TtsMutation", &[
        ("enable", Method("tts.enable")),
        ("disable", Method("tts.disable")),
        ("convert", Method("tts.convert")),
        ("setProvider", Method("tts.setProvider")),
    ]),
    ("SttMutation", &[
        ("transcribe", Method("stt.transcribe")),
        ("setProvider", Method("stt.setProvider")),
    ]),
    ("VoiceMutation", &[
        ("saveKey", Method("voice.config.save_key")),
        ("saveSettings", Method("voice.config.save_settings")),
        ("removeKey", Method("voice.config.remove_key")),
        ("toggleProvider", Method("voice.provider.toggle")),
        ("sessionOverrideSet", Method("voice.override.session.set")),
        (
            "sessionOverrideClear",
            Method("voice.override.session.clear"),
        ),
        ("channelOverrideSet", Method("voice.override.channel.set")),
        (
            "channelOverrideClear",
            Method("voice.override.channel.clear"),
        ),
    ]),
    ("SkillsMutation", &[
        ("install", Method("skills.install")),
        ("remove", Method("skills.remove")),
        ("update", Method("skills.update")),
        ("reposRemove", Method("skills.repos.remove")),
        ("emergencyDisable", Method("skills.emergency_disable")),
        ("trust", Method("skills.skill.trust")),
        ("enable", Method("skills.skill.enable")),
        ("disable", Method("skills.skill.disable")),
        ("installDep", Method("skills.install_dep")),
    ]),
    ("ModelMutation", &[
        ("enable", Method("models.enable")),
        ("disable", Method("models.disable")),
        ("detectSupported", Method("models.detect_supported")),
        ("test", Method("models.test")),
    ]),
    ("ProviderMutation", &[
        ("saveKey", Method("providers.save_key")),
        ("validateKey", Method("providers.validate_key")),
        ("saveModel", Method("providers.save_model")),
        ("saveModels", Method("providers.save_models")),
        ("removeKey", Method("providers.remove_key")),
        ("addCustom", Method("providers.add_custom")),
        ("oauthStart", Method("providers.oauth.start")),
        ("oauthComplete", Method("providers.oauth.complete")),
        ("local", Namespace("LocalLlmMutation")),
    ]),
    ("LocalLlmMutation", &[
        ("configure", Method("providers.local.configure")),
        (
            "configureCustom",
            Method("providers.local.configure_custom"),
        ),
        ("removeModel", Method("providers.local.remove_model")),
    ]),
    ("McpMutation", &[
        ("add", Method("mcp.add")),
        ("remove", Method("mcp.remove")),
        ("enable", Method("mcp.enable")),
        ("disable", Method("mcp.disable")),
        ("restart", Method("mcp.restart")),
        ("reauth", Method("mcp.reauth")),
        ("update", Method("mcp.update")),
        ("oauthStart", Method("mcp.oauth.start")),
        ("oauthComplete", Method("mcp.oauth.complete")),
    ]),
    ("ProjectMutation", &[
        ("upsert", Method("projects.upsert")),
        ("delete", Method("projects.delete")),
        ("detect", Method("projects.detect")),
    ]),
    ("ExecApprovalMutation", &[
        ("set", Method("exec.approvals.set")),
        ("setNodeConfig", Method("exec.approvals.node.set")),
        ("request", Method("exec.approval.request")),
        ("resolve", Method("exec.approval.resolve")),
    ]),
    ("LogsMutation", &[("ack", Method("logs.ack"))]),
    ("MemoryMutation", &[(
        "updateConfig",
        Method("memory.config.update"),
    )]),
    ("HooksMutation", &[
        ("enable", Method("hooks.enable")),
        ("disable", Method("hooks.disable")),
        ("save", Method("hooks.save")),
        ("reload", Method("hooks.reload")),
    ]),
    ("AgentMutation", &[
        ("run", Method("agent")),
        ("runWait", Method("agent.wait")),
        ("updateIdentity", Method("agent.identity.update")),
        ("updateSoul", Method("agent.identity.update_soul")),
    ]),
    ("BrowserMutation", &[("request", Method("browser.request"))]),
    ("SubscriptionRoot", &[
        ("chatEvent", Event("chat")),
        ("sessionChanged", Event("session")),
        ("cronNotification", Event("cron")),
        ("channelEvent", Event("channel")),
        ("nodeEvent", Event("node")),
        ("tick", Event("tick")),
        ("logEntry", Event("logs")),
        ("mcpStatusChanged", Event("mcp.status")),
        ("approvalEvent", Event("exec.approval.requested")),
        ("configChanged", Event("config")),
        ("presenceChanged", Event("presence")),
        ("metricsUpdate", Event("metrics.update")),
        ("updateAvailable", Event("update.available")),
        ("voiceConfigChanged", Event("voice.config.changed")),
        ("skillsInstallProgress", Event("skills.install.progress")),
        ("allEvents", Event(ALL_EVENTS)),
    ]),
];

fn fields_of(type_name: &str) -> Option<Fields> {
    OPERATIONS
        .iter()
        .find(|(name, _)| *name == type_name)
        .map(|(_, fields)| *fields)
}

pub(crate) fn find_operation(type_name: &str, field: &str) -> Option<Operation> {
    fields_of(type_name)?
        .iter()
        .find(|(name, _)| *name == field)
        .map(|(_, operation)| *operation)
}

/// Whether the fields of this type are operations, not the data of a result.
///
/// True for a namespace even when none of its fields is declared, so that a
/// forgotten type is refused.
pub(crate) fn is_operation_type(type_name: &str) -> bool {
    fields_of(type_name).is_some()
        || all_operations()
            .any(|(_, _, operation)| matches!(operation, Namespace(child) if child == type_name))
}

/// Every declaration, as `(type, field, operation)`.
pub fn all_operations() -> impl Iterator<Item = (&'static str, &'static str, Operation)> {
    OPERATIONS.iter().flat_map(|(type_name, fields)| {
        fields
            .iter()
            .map(move |(field, operation)| (*type_name, *field, *operation))
    })
}
