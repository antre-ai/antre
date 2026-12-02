// ── Memory section ────────────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { SaveButton, SectionHeading, StatusMessage, SubHeading, useSaveState } from "../../components/forms";
import { RichText } from "../../components/RichText";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { targetChecked, targetValue } from "../../typed-events";
import type { RpcResponse } from "./_shared";
import { rerender } from "./_shared";
import { CompactionSettings } from "./CompactionSettings";

interface MemoryStatus {
	total_files?: number;
	total_chunks?: number;
	embedding_model?: string;
	db_size_display?: string;
	backend_type?: string;
	hnsw_percent?: number | null;
}

interface MemoryConfig {
	style?: string;
	agent_write_mode?: string;
	user_profile_write_mode?: string;
	backend?: string;
	provider?: string;
	citations?: string;
	llm_reranking?: boolean;
	search_merge_strategy?: string;
	session_export?: string;
	prompt_memory_mode?: string;
	qmd_feature_enabled?: boolean;
	zvec_feature_enabled?: boolean;
	enable_prefetch?: boolean;
	prefetch_limit?: number;
	auto_extract_interval?: number;
	enable_session_summary?: boolean;
	enable_self_improvement?: boolean;
}

interface QmdStatus {
	available?: boolean;
	version?: string;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Large component managing memory settings with QMD integration
export function MemorySection(): VNode {
	const [memStatus, setMemStatus] = useState<MemoryStatus | null>(null);
	const [memConfig, setMemConfig] = useState<MemoryConfig | null>(null);
	const [qmdStatus, setQmdStatus] = useState<QmdStatus | null>(null);
	const [memLoading, setMemLoading] = useState(true);
	const save = useSaveState();

	const [style, setStyle] = useState("hybrid");
	const [agentWriteMode, setAgentWriteMode] = useState("hybrid");
	const [userProfileWriteMode, setUserProfileWriteMode] = useState("explicit-and-auto");
	const [backend, setBackend] = useState("builtin");
	const [provider, setProvider] = useState("auto");
	const [citations, setCitations] = useState("auto");
	const [llmReranking, setLlmReranking] = useState(false);
	const [searchMergeStrategy, setSearchMergeStrategy] = useState("rrf");
	const [sessionExport, setSessionExport] = useState("on-new-or-reset");
	const [promptMemoryMode, setPromptMemoryMode] = useState("live-reload");
	const [enablePrefetch, setEnablePrefetch] = useState(true);
	const [prefetchLimit, setPrefetchLimit] = useState(3);
	const [autoExtractInterval, setAutoExtractInterval] = useState(5);
	const [enableSessionSummary, setEnableSessionSummary] = useState(true);
	const [enableSelfImprovement, setEnableSelfImprovement] = useState(true);

	useEffect(() => {
		Promise.all([sendRpc("memory.status", {}), sendRpc("memory.config.get", {}), sendRpc("memory.qmd.status", {})])
			.then(([statusRes, configRes, qmdRes]: [RpcResponse, RpcResponse, RpcResponse]) => {
				if (statusRes?.ok) {
					setMemStatus(statusRes.payload as MemoryStatus);
				}
				if (configRes?.ok) {
					const cfg = configRes.payload as MemoryConfig;
					setMemConfig(cfg);
					setStyle(cfg.style || "hybrid");
					setAgentWriteMode(cfg.agent_write_mode || "hybrid");
					setUserProfileWriteMode(cfg.user_profile_write_mode || "explicit-and-auto");
					setBackend(cfg.backend || "builtin");
					setProvider(cfg.provider || "auto");
					setCitations(cfg.citations || "auto");
					setLlmReranking(cfg.llm_reranking ?? false);
					setSearchMergeStrategy(cfg.search_merge_strategy || "rrf");
					setSessionExport(cfg.session_export || "on-new-or-reset");
					setPromptMemoryMode(cfg.prompt_memory_mode || "live-reload");
					setEnablePrefetch(cfg.enable_prefetch ?? true);
					setPrefetchLimit(cfg.prefetch_limit ?? 3);
					setAutoExtractInterval(cfg.auto_extract_interval ?? 5);
					setEnableSessionSummary(cfg.enable_session_summary ?? true);
					setEnableSelfImprovement(cfg.enable_self_improvement ?? true);
				}
				if (qmdRes?.ok) {
					setQmdStatus(qmdRes.payload as QmdStatus);
				}
				setMemLoading(false);
				rerender();
			})
			.catch(() => {
				setMemLoading(false);
				rerender();
			});
	}, []);

	function onSave(e: Event): void {
		e.preventDefault();
		save.setError(null);
		save.setSaving(true);

		sendRpc("memory.config.update", {
			style,
			agent_write_mode: agentWriteMode,
			user_profile_write_mode: userProfileWriteMode,
			backend,
			provider,
			citations,
			llm_reranking: llmReranking,
			search_merge_strategy: searchMergeStrategy,
			session_export: sessionExport,
			prompt_memory_mode: promptMemoryMode,
			enable_prefetch: enablePrefetch,
			prefetch_limit: prefetchLimit,
			auto_extract_interval: autoExtractInterval,
			enable_session_summary: enableSessionSummary,
			enable_self_improvement: enableSelfImprovement,
		}).then((res: RpcResponse) => {
			save.setSaving(false);
			if (res?.ok) {
				setMemConfig(res.payload as MemoryConfig);
				save.flashSaved();
			} else {
				save.setError((res?.error as { message?: string })?.message || t("common:errors.saveFailed"));
			}
			rerender();
		});
	}

	if (memLoading) {
		return (
			<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
				<SectionHeading title={t("settings:memory.title")} />
				<div className="text-xs text-[var(--muted)]">{t("common:status.loading")}</div>
			</div>
		);
	}

	const qmdFeatureEnabled = memConfig?.qmd_feature_enabled !== false;
	const zvecFeatureEnabled = memConfig?.zvec_feature_enabled !== false;
	const qmdAvailable = qmdStatus?.available === true;

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<SectionHeading title={t("settings:memory.title")} />
			<p className="text-xs text-[var(--muted)] leading-relaxed max-w-form" style={{ margin: 0 }}>
				{t("settings:memory.description")}
			</p>

			{memStatus ? (
				<div
					style={{
						maxWidth: "600px",
						padding: "12px 16px",
						borderRadius: "6px",
						border: "1px solid var(--border)",
						background: "var(--bg)",
					}}
				>
					<SubHeading title={t("settings:memory.statusHeading")} />
					<div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
						<span className="text-xs text-[var(--muted)]">{t("settings:memory.backendLabel")}</span>
						<span
							style={{
								fontSize: ".7rem",
								fontWeight: 600,
								padding: "2px 8px",
								borderRadius: "4px",
								background:
									memStatus.backend_type === "zvec"
										? "var(--accent)"
										: memStatus.backend_type === "qmd"
											? "var(--warning)"
											: "var(--surface)",
								color:
									memStatus.backend_type === "zvec" || memStatus.backend_type === "qmd" ? "var(--bg)" : "var(--text)",
								textTransform: "uppercase",
							}}
						>
							{memStatus.backend_type || "builtin"}
						</span>
						{memStatus.hnsw_percent == null ? null : (
							<span className="text-xs text-[var(--muted)]">
								{t("settings:memory.hnsw", { percent: memStatus.hnsw_percent })}
							</span>
						)}
					</div>
					<div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: "8px 16px", fontSize: ".8rem" }}>
						<div>
							<span className="text-[var(--muted)]">{t("settings:memory.files")}</span>
							<span className="text-[var(--text)]" style={{ marginLeft: "6px" }}>
								{memStatus.total_files || 0}
							</span>
						</div>
						<div>
							<span className="text-[var(--muted)]">{t("settings:memory.chunks")}</span>
							<span className="text-[var(--text)]" style={{ marginLeft: "6px" }}>
								{memStatus.total_chunks || 0}
							</span>
						</div>
						<div>
							<span className="text-[var(--muted)]">{t("settings:memory.model")}</span>
							<span
								className="text-[var(--text)]"
								style={{ marginLeft: "6px", fontFamily: "var(--font-mono)", fontSize: ".75rem" }}
							>
								{memStatus.embedding_model || "none"}
							</span>
						</div>
						<div>
							<span className="text-[var(--muted)]">{t("settings:memory.dbSize")}</span>
							<span className="text-[var(--text)]" style={{ marginLeft: "6px" }}>
								{memStatus.db_size_display || "0 B"}
							</span>
						</div>
					</div>
				</div>
			) : null}

			<form onSubmit={onSave} style={{ maxWidth: "600px", display: "flex", flexDirection: "column", gap: "16px" }}>
				<div>
					<SubHeading title={t("settings:memory.styleTitle")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						<RichText text={t("settings:memory.styleHint")} />
					</p>
					<select
						className="provider-key-input"
						style={{ width: "auto", minWidth: "240px" }}
						value={style}
						onChange={(e: Event) => {
							setStyle(targetValue(e));
							rerender();
						}}
					>
						<option value="hybrid">{t("settings:memory.styleHybrid")}</option>
						<option value="prompt-only">{t("settings:memory.stylePromptOnly")}</option>
						<option value="search-only">{t("settings:memory.styleSearchOnly")}</option>
						<option value="off">{t("settings:memory.off")}</option>
					</select>
				</div>

				<div>
					<SubHeading title={t("settings:memory.backendHeading")} />
					<div
						style={{
							marginBottom: "12px",
							padding: "12px",
							borderRadius: "6px",
							border: "1px solid var(--border)",
							background: "var(--bg)",
							fontSize: ".75rem",
						}}
					>
						<table style={{ width: "100%", borderCollapse: "collapse" }}>
							<thead>
								<tr style={{ borderBottom: "1px solid var(--border)" }}>
									<th style={{ textAlign: "left", padding: "4px 8px 8px 0", color: "var(--muted)", fontWeight: 500 }}>
										{t("settings:memory.feature")}
									</th>
									<th style={{ textAlign: "center", padding: "4px 8px 8px", color: "var(--muted)", fontWeight: 500 }}>
										{t("settings:memory.builtIn")}
									</th>
									<th style={{ textAlign: "center", padding: "4px 8px 8px", color: "var(--muted)", fontWeight: 500 }}>
										{t("settings:memory.zvec")}
									</th>
									<th style={{ textAlign: "center", padding: "4px 8px 8px", color: "var(--muted)", fontWeight: 500 }}>
										{t("settings:memory.qmd")}
									</th>
								</tr>
							</thead>
							<tbody>
								<tr>
									<td style={{ padding: "6px 8px 6px 0", color: "var(--text)" }}>{t("settings:memory.searchType")}</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.builtInSearchType")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.zvecSearchType")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.qmdSearchType")}
									</td>
								</tr>
								<tr>
									<td style={{ padding: "6px 8px 6px 0", color: "var(--text)" }}>
										{t("settings:memory.externalDependency")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--accent)" }}>
										{t("settings:memory.noDependency")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.cppZvecLibrary")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.nodejsBun")}
									</td>
								</tr>
								<tr>
									<td style={{ padding: "6px 8px 6px 0", color: "var(--text)" }}>
										{t("settings:memory.embeddingCache")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.sqlite")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.redbLsmTree")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>{"\u2717"}</td>
								</tr>
								<tr>
									<td style={{ padding: "6px 8px 6px 0", color: "var(--text)" }}>
										{t("settings:memory.batchOperations")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--accent)" }}>{"\u2713"}</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--accent)" }}>{"\u2713"}</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>{"\u2717"}</td>
								</tr>
								<tr>
									<td style={{ padding: "6px 8px 6px 0", color: "var(--text)" }}>
										{t("settings:memory.gracefulFallback")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>N/A</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--accent)" }}>
										{t("settings:memory.fallbackToSqlite")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--accent)" }}>
										{t("settings:memory.fallbackToSqlite")}
									</td>
								</tr>
								<tr>
									<td style={{ padding: "6px 8px 6px 0", color: "var(--text)" }}>{t("settings:memory.reranking")}</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--accent)" }}>{"\u2713"}</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--accent)" }}>
										{t("settings:memory.rerankingZvec")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--accent)" }}>
										{t("settings:memory.rerankingQmd")}
									</td>
								</tr>
								<tr>
									<td style={{ padding: "6px 8px 6px 0", color: "var(--text)" }}>{t("settings:memory.bestFor")}</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.mostUsers")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.zvecBestFor")}
									</td>
									<td style={{ padding: "6px 8px", textAlign: "center", color: "var(--muted)" }}>
										{t("settings:memory.powerUsers")}
									</td>
								</tr>
							</tbody>
						</table>
					</div>

					<div style={{ display: "flex", gap: "8px" }}>
						<button
							type="button"
							className={`provider-btn ${backend === "builtin" ? "" : "provider-btn-secondary"}`}
							onClick={() => {
								setBackend("builtin");
								rerender();
							}}
						>
							{t("settings:memory.builtInRecommended")}
						</button>
						<button
							type="button"
							className={`provider-btn ${backend === "zvec" ? "" : "provider-btn-secondary"}`}
							disabled={!zvecFeatureEnabled}
							onClick={() => {
								setBackend("zvec");
								rerender();
							}}
						>
							{t("settings:memory.zvecLabel")}
						</button>
						<button
							type="button"
							className={`provider-btn ${backend === "qmd" ? "" : "provider-btn-secondary"}`}
							disabled={!qmdFeatureEnabled}
							onClick={() => {
								setBackend("qmd");
								rerender();
							}}
						>
							{t("settings:memory.qmd")}
						</button>
					</div>

					{qmdFeatureEnabled ? null : (
						<div className="text-xs text-[var(--error)]" style={{ marginTop: "8px" }}>
							{t("settings:memory.qmdRebuild")}{" "}
							<code style={{ fontFamily: "var(--font-mono)", fontSize: ".7rem" }}>--features qmd</code>
						</div>
					)}
					{zvecFeatureEnabled ? null : (
						<div className="text-xs text-[var(--error)]" style={{ marginTop: "8px" }}>
							{t("settings:memory.zvecRebuild")}{" "}
							<code style={{ fontFamily: "var(--font-mono)", fontSize: ".7rem" }}>--features zvec</code>
						</div>
					)}

					{backend === "qmd" ? (
						<div
							style={{
								marginTop: "12px",
								padding: "12px",
								borderRadius: "6px",
								border: "1px solid var(--border)",
								background: "var(--bg)",
							}}
						>
							<h4 className="text-xs font-medium text-[var(--text-strong)]" style={{ margin: "0 0 8px" }}>
								{t("settings:memory.qmdStatus")}
							</h4>
							{qmdAvailable ? (
								<div
									className="text-xs"
									style={{ color: "var(--accent)", display: "flex", alignItems: "center", gap: "6px" }}
								>
									{t("settings:memory.qmdInstalled")}{" "}
									{qmdStatus?.version ? <span className="text-[var(--muted)]">({qmdStatus.version})</span> : null}
								</div>
							) : (
								<div>
									<div className="text-xs" style={{ color: "var(--error)", marginBottom: "8px" }}>
										{t("settings:memory.qmdNotInstalled")}
									</div>
									<div className="text-xs text-[var(--muted)]" style={{ lineHeight: 1.6 }}>
										<strong style={{ color: "var(--text)" }}>{t("settings:memory.installation")}</strong>
										<br />
										<code
											style={{
												fontFamily: "var(--font-mono)",
												fontSize: ".7rem",
												background: "var(--surface)",
												padding: "2px 4px",
												borderRadius: "3px",
											}}
										>
											npm install -g @tobilu/qmd
										</code>
										<span style={{ margin: "0 4px" }}>{t("settings:memory.or")}</span>
										<code
											style={{
												fontFamily: "var(--font-mono)",
												fontSize: ".7rem",
												background: "var(--surface)",
												padding: "2px 4px",
												borderRadius: "3px",
											}}
										>
											bun install -g @tobilu/qmd
										</code>
										<br />
										<br />
										{t("settings:memory.verifyCli")}
										<code
											style={{
												display: "block",
												marginTop: "4px",
												fontFamily: "var(--font-mono)",
												fontSize: ".7rem",
												background: "var(--surface)",
												padding: "2px 4px",
												borderRadius: "3px",
											}}
										>
											qmd --version
										</code>
										<br />
										<a
											href="https://github.com/tobi/qmd"
											target="_blank"
											rel="noopener"
											style={{ color: "var(--accent)" }}
										>
											{t("settings:memory.viewDocumentation")}
										</a>
									</div>
								</div>
							)}
						</div>
					) : null}
				</div>

				<div>
					<SubHeading title={t("settings:memory.promptModeTitle")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						<RichText text={t("settings:memory.promptModeHint")} />
					</p>
					<select
						className="provider-key-input"
						style={{ width: "auto", minWidth: "260px" }}
						value={promptMemoryMode}
						disabled={style === "search-only" || style === "off"}
						onChange={(e: Event) => {
							setPromptMemoryMode(targetValue(e));
							rerender();
						}}
					>
						<option value="live-reload">{t("settings:memory.liveReload")}</option>
						<option value="frozen-at-session-start">{t("settings:memory.frozen")}</option>
					</select>
					{style === "search-only" || style === "off" ? (
						<div className="text-xs text-[var(--muted)]" style={{ marginTop: "8px" }}>
							{t("settings:memory.promptModeDisabled")}
						</div>
					) : null}
				</div>

				<div>
					<SubHeading title={t("settings:memory.writesTitle")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						<RichText text={t("settings:memory.writesHint")} />
					</p>
					<select
						className="provider-key-input"
						style={{ width: "auto", minWidth: "220px" }}
						value={agentWriteMode}
						onChange={(e: Event) => {
							setAgentWriteMode(targetValue(e));
							rerender();
						}}
					>
						<option value="hybrid">{t("settings:memory.writesHybrid")}</option>
						<option value="prompt-only">{t("settings:memory.writesPromptOnly")}</option>
						<option value="search-only">{t("settings:memory.writesSearchOnly")}</option>
						<option value="off">{t("settings:memory.off")}</option>
					</select>
				</div>

				<div>
					<SubHeading title={t("settings:memory.userWritesTitle")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						<RichText text={t("settings:memory.userWritesHint")} />
					</p>
					<select
						className="provider-key-input"
						style={{ width: "auto", minWidth: "250px" }}
						value={userProfileWriteMode}
						onChange={(e: Event) => {
							setUserProfileWriteMode(targetValue(e));
							rerender();
						}}
					>
						<option value="explicit-and-auto">{t("settings:memory.userWritesAuto")}</option>
						<option value="explicit-only">{t("settings:memory.userWritesExplicit")}</option>
						<option value="off">{t("settings:memory.userWritesOff")}</option>
					</select>
				</div>

				<div>
					<SubHeading title={t("settings:memory.embeddingTitle")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						{t("settings:memory.embeddingHint")}
					</p>
					<select
						className="provider-key-input"
						style={{ width: "auto", minWidth: "220px" }}
						value={provider}
						disabled={backend === "qmd"}
						onChange={(e: Event) => {
							setProvider(targetValue(e));
							rerender();
						}}
					>
						<option value="auto">{t("projects:autoDetect")}</option>
						<option value="local">{t("settings:memory.localGguf")}</option>
						<option value="ollama">Ollama</option>
						<option value="openai">OpenAI</option>
						<option value="custom">{t("settings:memory.customOpenai")}</option>
					</select>
					{backend === "qmd" ? (
						<div className="text-xs text-[var(--muted)]" style={{ marginTop: "8px" }}>
							{t("settings:memory.embeddingKept")}
						</div>
					) : null}
				</div>

				<div>
					<SubHeading title={t("settings:memory.citations")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						{t("settings:memory.citationsDescription")}
					</p>
					<select
						className="provider-key-input"
						style={{ width: "auto", minWidth: "150px" }}
						value={citations}
						onChange={(e: Event) => {
							setCitations(targetValue(e));
							rerender();
						}}
					>
						<option value="auto">{t("settings:memory.citationsAuto")}</option>
						<option value="on">{t("settings:memory.citationsAlways")}</option>
						<option value="off">{t("settings:memory.citationsNever")}</option>
					</select>
				</div>

				<div>
					<SubHeading title={t("settings:memory.mergeTitle")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						{t("settings:memory.mergeHint")}
					</p>
					<select
						className="provider-key-input"
						style={{ width: "auto", minWidth: "180px" }}
						value={searchMergeStrategy}
						onChange={(e: Event) => {
							setSearchMergeStrategy(targetValue(e));
							rerender();
						}}
					>
						<option value="rrf">RRF</option>
						<option value="linear">{t("settings:memory.mergeLinear")}</option>
					</select>
				</div>

				<div>
					<label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
						<input
							type="checkbox"
							checked={llmReranking}
							onChange={(e: Event) => {
								setLlmReranking(targetChecked(e));
								rerender();
							}}
						/>
						<div>
							<span className="text-sm font-medium text-[var(--text-strong)]">{t("settings:memory.llmReranking")}</span>
							<p className="text-xs text-[var(--muted)]" style={{ margin: "2px 0 0" }}>
								{t("settings:memory.llmRerankingDescription")}
							</p>
						</div>
					</label>
				</div>

				<div>
					<SubHeading title={t("settings:memory.selfImproveTitle")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						{t("settings:memory.selfImproveHint")}
					</p>
					<div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
						<label className="text-xs flex items-center gap-2 cursor-pointer">
							<input
								type="checkbox"
								checked={enableSelfImprovement}
								onChange={(e: Event) => {
									setEnableSelfImprovement(targetChecked(e));
									rerender();
								}}
							/>
							<div>
								<span className="text-[var(--text)]">{t("settings:memory.skillPrompting")}</span>
								<span className="text-[var(--muted)] block text-[.7rem]">
									{t("settings:memory.skillPromptingHint")}
								</span>
							</div>
						</label>
						<label className="text-xs flex items-center gap-2 cursor-pointer">
							<input
								type="checkbox"
								checked={enablePrefetch}
								onChange={(e: Event) => {
									setEnablePrefetch(targetChecked(e));
									rerender();
								}}
							/>
							<div>
								<span className="text-[var(--text)]">{t("settings:memory.recall")}</span>
								<span className="text-[var(--muted)] block text-[.7rem]">{t("settings:memory.recallHint")}</span>
							</div>
						</label>
						{enablePrefetch ? (
							<div style={{ marginLeft: "24px" }}>
								<label className="text-xs text-[var(--muted)]">
									{t("settings:memory.recallMax")}{" "}
									<input
										type="number"
										min={1}
										max={10}
										className="provider-key-input"
										style={{ width: "60px", marginLeft: "4px" }}
										value={prefetchLimit}
										onChange={(e: Event) => {
											setPrefetchLimit(Number.parseInt(targetValue(e), 10) || 3);
											rerender();
										}}
									/>
								</label>
							</div>
						) : null}
						<label className="text-xs flex items-center gap-2 cursor-pointer">
							<input
								type="checkbox"
								checked={autoExtractInterval > 0}
								onChange={(e: Event) => {
									setAutoExtractInterval(targetChecked(e) ? 5 : 0);
									rerender();
								}}
							/>
							<div>
								<span className="text-[var(--text)]">{t("settings:memory.extraction")}</span>
								<span className="text-[var(--muted)] block text-[.7rem]">{t("settings:memory.extractionHint")}</span>
							</div>
						</label>
						{autoExtractInterval > 0 ? (
							<div style={{ marginLeft: "24px" }}>
								<label className="text-xs text-[var(--muted)]">
									{t("settings:memory.every")}{" "}
									<input
										type="number"
										min={1}
										max={50}
										className="provider-key-input"
										style={{ width: "60px", margin: "0 4px" }}
										value={autoExtractInterval}
										onChange={(e: Event) => {
											setAutoExtractInterval(Number.parseInt(targetValue(e), 10) || 5);
											rerender();
										}}
									/>
									{t("settings:memory.turns")}
								</label>
							</div>
						) : null}
						<label className="text-xs flex items-center gap-2 cursor-pointer">
							<input
								type="checkbox"
								checked={enableSessionSummary}
								onChange={(e: Event) => {
									setEnableSessionSummary(targetChecked(e));
									rerender();
								}}
							/>
							<div>
								<span className="text-[var(--text)]">{t("settings:memory.sessionSummary")}</span>
								<span className="text-[var(--muted)] block text-[.7rem]">
									{t("settings:memory.sessionSummaryHint")}
								</span>
							</div>
						</label>
					</div>
				</div>

				<div>
					<SubHeading title={t("settings:memory.sessionExport")} />
					<p className="text-xs text-[var(--muted)]" style={{ margin: "0 0 8px" }}>
						{t("settings:memory.sessionExportHint")}
					</p>
					<select
						className="provider-key-input"
						style={{ width: "auto", minWidth: "220px" }}
						value={sessionExport}
						onChange={(e: Event) => {
							setSessionExport(targetValue(e));
							rerender();
						}}
					>
						<option value="on-new-or-reset">{t("settings:memory.onSessionChange")}</option>
						<option value="off">{t("settings:memory.off")}</option>
					</select>
				</div>

				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: "8px",
						paddingTop: "8px",
						borderTop: "1px solid var(--border)",
					}}
				>
					<SaveButton saving={save.saving} saved={save.saved} type="submit" />
					<StatusMessage error={save.error} success={save.saved ? t("common:actions.saved") : null} />
				</div>
			</form>
			<CompactionSettings />
		</div>
	);
}
