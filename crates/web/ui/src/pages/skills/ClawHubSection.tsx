// ── ClawHub skill search, detail, and install ────────────────

import { useSignal } from "@preact/signals";
import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge, type Tone } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { SearchInput } from "../../components/ui/Input";
import { KeyValue, type KeyValueItem } from "../../components/ui/KeyValue";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatCompact, formatRelative } from "../../format";
import { sendRpc } from "../../helpers";
import { hasTranslation, t } from "../../i18n";
import { Picture } from "./Picture";
import { failureText, INSTALL_TIMEOUT_MS, reasonOf } from "./store";

// ── Types ────────────────────────────────────────────────────

interface ClawHubResult {
	score: number;
	slug: string;
	displayName?: string;
	summary?: string;
	updatedAt?: number;
	version?: string;
	downloads?: number;
	ownerHandle?: string;
	ownerImage?: string;
	installRef?: string;
	stars?: number;
}

interface ScanData {
	status?: string;
	hasWarnings?: boolean;
	virustotalUrl?: string;
	scanners?: {
		vt?: { verdict?: string; analysis?: string };
		llm?: { verdict?: string; analysis?: string };
	};
}

interface ClawHubSkillInfo {
	skill: {
		slug: string;
		displayName?: string;
		summary?: string;
		stats?: { downloads?: number; installsAllTime?: number; stars?: number };
	};
	latestVersion?: { version: string; changelog?: string; license?: string };
	owner?: { handle?: string; displayName?: string; image?: string };
	moderation?: { isSuspicious?: boolean; verdict?: string } | null;
}

/** The gateway asks clawhub.ai, which takes its time. */
const CLAWHUB_TIMEOUT_MS = 20_000;

// ── Security scan ────────────────────────────────────────────

const VERDICT_TONES: Record<string, Tone> = { benign: "ok", clean: "ok", malicious: "error" };

/** The words of ClawHub: those that Antre knows are translated. */
function verdictText(verdict: string | undefined): string {
	if (!verdict) return t("skills:clawhub.verdict.unknown");
	const key = `skills:clawhub.verdict.${verdict}`;
	return hasTranslation(key) ? t(key) : verdict;
}

function Verdict({ verdict }: { verdict?: string }): VNode {
	return <Badge tone={VERDICT_TONES[verdict ?? ""] ?? "warn"}>{verdictText(verdict)}</Badge>;
}

function SecurityScan({ scan }: { scan: ScanData }): VNode {
	const clean = scan.status === "clean";
	const { vt, llm } = scan.scanners ?? {};
	return (
		<Notice
			tone={clean ? "ok" : scan.status === "malicious" ? "error" : "warn"}
			live="off"
			title={
				<>
					{t("skills:clawhub.securityScan", { status: verdictText(scan.status) })}
					{!clean && scan.hasWarnings ? ` ${t("skills:clawhub.hasWarnings")}` : ""}
				</>
			}
		>
			<div className="flex flex-col gap-1">
				{vt ? (
					<div className="flex flex-wrap items-center gap-2">
						<span>VirusTotal</span>
						<Verdict verdict={vt.verdict} />
						{scan.virustotalUrl ? (
							<ExternalLink href={scan.virustotalUrl}>{t("skills:clawhub.viewReport")}</ExternalLink>
						) : null}
					</div>
				) : null}
				{llm ? (
					<div className="flex flex-wrap items-center gap-2">
						<span>{t("skills:clawhub.aiAnalysis")}</span>
						<Verdict verdict={llm.verdict} />
					</div>
				) : null}
			</div>
		</Notice>
	);
}

// ── What a result opens ──────────────────────────────────────

function facts({ skill, owner, latestVersion: version }: ClawHubSkillInfo, result: ClawHubResult): KeyValueItem[] {
	const { stars, downloads, installsAllTime } = skill.stats ?? {};
	const usage = countsText({
		stars: result.stars ? 0 : stars,
		downloads: result.downloads ? 0 : downloads,
		installsAllTime,
	});
	const publisher = owner?.displayName || (owner?.handle ? `@${owner.handle}` : "");
	const items: KeyValueItem[] = [];
	if (publisher)
		items.push({
			label: t("skills:author"),
			value: (
				<>
					{owner?.image ? <Picture size="sm" src={owner.image} name={publisher.replace(/^@/, "")} /> : null}
					{publisher}
				</>
			),
		});
	if (version) items.push({ label: t("skills:version"), value: version.version, mono: true });
	if (usage) items.push({ label: t("skills:clawhub.usage"), value: usage });
	if (version?.license) items.push({ label: t("skills:clawhub.license"), value: version.license });
	return items;
}

interface ClawHubFactsProps {
	info: ClawHubSkillInfo;
	scan: ScanData | null;
	/** What the row above already says. */
	result: ClawHubResult;
}

function ClawHubFacts({ info, scan, result }: ClawHubFactsProps): VNode {
	const { skill, latestVersion: version } = info;
	const items = facts(info, result);
	return (
		<>
			{skill.summary && skill.summary !== result.summary ? <p className="text-body">{skill.summary}</p> : null}
			{items.length ? <KeyValue items={items} /> : null}
			{scan ? <SecurityScan scan={scan} /> : null}
			{version?.changelog ? (
				<CodeBlock
					wrap
					showLabel
					copy={false}
					className="max-h-48"
					label={t("skills:clawhub.changelog", { version: version.version })}
					text={version.changelog}
				/>
			) : null}
		</>
	);
}

interface ClawHubDetailProps {
	result: ClawHubResult;
	onInstalled: () => void;
}

function ClawHubDetail({ result, onInstalled }: ClawHubDetailProps): VNode {
	const { slug } = result;
	const reference = result.installRef || slug;
	const info = useSignal<ClawHubSkillInfo | null>(null);
	const scan = useSignal<ScanData | null>(null);
	const loading = useSignal(true);
	const unreadable = useSignal<string | null>(null);
	const failure = useSignal<string | null>(null);
	const installing = useSignal(false);
	const installed = useSignal(false);

	async function load(): Promise<void> {
		loading.value = true;
		const [about, safety] = await Promise.all([
			sendRpc<ClawHubSkillInfo>("skills.clawhub.info", { reference }, CLAWHUB_TIMEOUT_MS),
			sendRpc<{ security?: ScanData }>("skills.clawhub.scan", { reference }, CLAWHUB_TIMEOUT_MS),
		]);
		loading.value = false;
		info.value = about.ok ? (about.payload ?? null) : null;
		unreadable.value = about.ok ? null : reasonOf(about);
		scan.value = (safety.ok && safety.payload?.security) || null;
	}

	useEffect(() => void load(), []);

	async function install(): Promise<void> {
		installing.value = true;
		failure.value = null;
		const res = await sendRpc("skills.clawhub.install", { reference }, INSTALL_TIMEOUT_MS);
		installing.value = false;
		if (!res?.ok) {
			failure.value = failureText(res);
			return;
		}
		installed.value = true;
		onInstalled();
	}

	const owner = info.value?.owner?.handle || result.ownerHandle || "_";
	return (
		<div className="flex flex-col gap-3 pt-2">
			{loading.value ? <Loading /> : null}
			{unreadable.value && !loading.value ? (
				<Notice
					tone="error"
					title={t("skills:clawhub.loadFailed")}
					actions={
						<Button size="sm" onClick={() => void load()}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{unreadable.value}
				</Notice>
			) : null}
			{info.value ? <ClawHubFacts info={info.value} scan={scan.value} result={result} /> : null}
			{failure.value ? <Notice tone="error">{failure.value}</Notice> : null}
			<div aria-live="polite" className="empty:hidden">
				{installed.value ? (
					<Notice tone="ok" title={t("skills:installedBadge")}>
						{t("skills:clawhub.installedText")}
					</Notice>
				) : null}
			</div>
			<Actions>
				<ButtonLink size="sm" external href={`https://clawhub.ai/${owner}/${slug}`}>
					{t("skills:clawhub.openPage")}
				</ButtonLink>
				{installed.value ? null : (
					<Button
						size="sm"
						variant="primary"
						busy={installing.value}
						disabled={loading.value}
						onClick={() => void install()}
					>
						{t("skills:install")}
					</Button>
				)}
			</Actions>
		</div>
	);
}

// ── Results ──────────────────────────────────────────────────

interface CountsProps {
	stars?: number;
	downloads?: number;
	installsAllTime?: number;
}

/** How much a skill is used, in one line; nothing for what is zero or unknown. */
function countsText({ stars, downloads, installsAllTime: installs }: CountsProps): string {
	return [
		stars ? t("skills:clawhub.stars", { count: stars, value: formatCompact(stars) }) : "",
		downloads ? t("skills:clawhub.downloads", { count: downloads, value: formatCompact(downloads) }) : "",
		installs ? t("skills:clawhub.installs", { count: installs, value: formatCompact(installs) }) : "",
	]
		.filter(Boolean)
		.join(" · ");
}

function ResultRow({ result, onInstalled }: { result: ClawHubResult; onInstalled: () => void }): VNode {
	const expanded = useSignal(false);
	const counts = countsText(result);
	return (
		<ListRow
			title={
				<>
					{result.ownerHandle ? (
						<>
							<span className="font-normal text-ink-muted">@{result.ownerHandle} /</span>{" "}
						</>
					) : null}
					<span>{result.displayName || result.slug}</span>
				</>
			}
			meta={
				<>
					{result.summary ? <div>{result.summary}</div> : null}
					{counts ? <div>{counts}</div> : null}
				</>
			}
			trailing={result.updatedAt ? formatRelative(result.updatedAt) : undefined}
			expanded={expanded.value}
			onSelect={() => {
				expanded.value = !expanded.value;
			}}
		>
			{expanded.value ? <ClawHubDetail result={result} onInstalled={onInstalled} /> : null}
		</ListRow>
	);
}

// ── Main section ─────────────────────────────────────────────

export function ClawHubSection({ onChanged }: { onChanged: () => void }): VNode {
	const query = useSignal("");
	const results = useSignal<ClawHubResult[]>([]);
	const searching = useSignal(false);
	const searched = useSignal(false);
	const error = useSignal<string | null>(null);
	const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const searchGeneration = useRef(0);

	useEffect(
		() => () => {
			searchGeneration.current += 1;
			if (searchTimer.current) clearTimeout(searchTimer.current);
		},
		[],
	);

	function doSearch(q: string, generation: number): void {
		if (generation !== searchGeneration.current) return;
		const trimmedQuery = q.trim();
		if (!trimmedQuery) {
			results.value = [];
			searched.value = false;
			error.value = null;
			return;
		}
		searching.value = true;
		error.value = null;
		sendRpc("skills.clawhub.search", { query: trimmedQuery }, CLAWHUB_TIMEOUT_MS)
			.then((res) => {
				if (generation !== searchGeneration.current) return;
				searching.value = false;
				searched.value = true;
				if (res?.ok) {
					const payload = res.payload as { results?: ClawHubResult[] } | undefined;
					results.value = payload?.results || [];
					console.info("ClawHub search completed", { query: trimmedQuery, resultCount: results.value.length });
					return;
				}
				results.value = [];
				error.value = reasonOf(res);
				console.error("ClawHub search failed", { query: trimmedQuery, error: res?.error });
			})
			.catch((cause: unknown) => {
				if (generation !== searchGeneration.current) return;
				searching.value = false;
				searched.value = true;
				results.value = [];
				error.value = cause instanceof Error ? cause.message : t("common:errors.unknown");
				console.error("ClawHub search failed", { query: trimmedQuery, cause });
			});
	}

	function searchNow(q: string): void {
		doSearch(q, ++searchGeneration.current);
	}

	function onInput(value: string): void {
		query.value = value;
		const generation = ++searchGeneration.current;
		searching.value = false;
		searched.value = false;
		results.value = [];
		error.value = null;
		if (searchTimer.current) clearTimeout(searchTimer.current);
		if (!value.trim()) return;
		searchTimer.current = setTimeout(() => doSearch(value, generation), 300);
	}

	return (
		<Section
			title="ClawHub"
			hint={
				<RichText
					text={t("skills:clawhub.tagline")}
					tags={{
						link: (children, key) => (
							<ExternalLink key={key} href="https://clawhub.ai">
								{children}
							</ExternalLink>
						),
					}}
				/>
			}
		>
			<form
				className="flex items-center gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (searchTimer.current) clearTimeout(searchTimer.current);
					searchNow(query.value);
				}}
			>
				<SearchInput
					className="min-w-0 flex-1"
					label={t("skills:clawhub.searchPlaceholder")}
					value={query.value}
					onInput={onInput}
				/>
				<Button type="submit" busy={searching.value} disabled={!query.value.trim()}>
					{t("skills:clawhub.search")}
				</Button>
			</form>
			{error.value ? (
				<Notice
					tone="error"
					title={t("skills:clawhub.searchFailed")}
					actions={
						<Button size="sm" onClick={() => searchNow(query.value)}>
							{t("common:actions.retry")}
						</Button>
					}
				>
					{error.value}
				</Notice>
			) : null}
			{searching.value ? <Loading label={t("skills:clawhub.searching")} /> : null}
			{results.value.length > 0 ? (
				<List label="ClawHub">
					{results.value.map((result) => (
						<ResultRow
							key={result.installRef || `${result.ownerHandle || ""}/${result.slug}`}
							result={result}
							onInstalled={onChanged}
						/>
					))}
				</List>
			) : null}
			{searched.value && !error.value && results.value.length === 0 ? (
				<EmptyState icon="search" title={t("skills:noMatch")}>
					{t("skills:clawhub.tryOther")}
				</EmptyState>
			) : null}
		</Section>
	);
}
