// ── ClawHub skill search, detail, and install ────────────────

import { useSignal } from "@preact/signals";
import type { ComponentChildren, VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Badge } from "../../components/ui/Badge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Actions } from "../../components/ui/Card";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { SearchInput } from "../../components/ui/Input";
import { List, ListRow } from "../../components/ui/List";
import { Notice } from "../../components/ui/Notice";
import { Section } from "../../components/ui/Page";
import { EmptyState, Loading } from "../../components/ui/States";
import { formatCompact, formatRelative } from "../../format";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { showToast } from "../../ui";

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

const CLAWHUB_SEARCH_TIMEOUT_MS = 20_000;

// ── Security scan ────────────────────────────────────────────

function Verdict({
	label,
	verdict,
	children,
}: {
	label: string;
	verdict?: string;
	children?: ComponentChildren;
}): VNode {
	return (
		<div className="flex flex-wrap items-center gap-2">
			<span>{label}</span>
			<Badge tone={verdict === "benign" ? "ok" : "warn"}>{verdict || t("skills:clawhub.unknown")}</Badge>
			{children}
		</div>
	);
}

function SecurityScan({ scan }: { scan: ScanData }): VNode {
	const clean = scan.status === "clean";
	const vt = scan.scanners?.vt;
	const llm = scan.scanners?.llm;
	const status = clean ? t("skills:clawhub.benign") : scan.status || t("skills:clawhub.unknownStatus");
	return (
		<Notice
			tone={clean ? "ok" : "warn"}
			title={
				<>
					{t("skills:clawhub.securityScan", { status })}
					{!clean && scan.hasWarnings ? ` ${t("skills:clawhub.hasWarnings")}` : ""}
				</>
			}
		>
			<div className="flex flex-col gap-1">
				{vt ? (
					<Verdict label="VirusTotal" verdict={vt.verdict}>
						{scan.virustotalUrl ? (
							<ExternalLink href={scan.virustotalUrl}>{t("skills:clawhub.viewReport")}</ExternalLink>
						) : null}
					</Verdict>
				) : null}
				{llm ? <Verdict label={t("skills:clawhub.aiAnalysis")} verdict={llm.verdict} /> : null}
			</div>
		</Notice>
	);
}

// ── What a result opens ──────────────────────────────────────

function ClawHubFacts({ info, scan }: { info: ClawHubSkillInfo; scan: ScanData | null }): VNode {
	const { skill, owner, latestVersion: version } = info;
	return (
		<>
			<div className="flex flex-wrap items-center gap-2">
				{owner?.image ? <img src={owner.image} alt="" className="size-7 rounded-full" /> : null}
				<h4 className="min-w-0 break-words font-display text-label text-ink-strong">
					{owner?.handle ? <span className="font-normal text-ink-muted">@{owner.handle} / </span> : null}
					{skill.displayName || skill.slug}
				</h4>
				{version ? <Badge outline>v{version.version}</Badge> : null}
			</div>
			{skill.summary ? <p className="text-body">{skill.summary}</p> : null}
			<Counts {...skill.stats} />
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
			{version?.license ? (
				<p className="text-small text-ink-muted">{t("skills:clawhub.license", { license: version.license })}</p>
			) : null}
		</>
	);
}

interface ClawHubDetailProps {
	slug: string;
	reference: string;
	onInstalled: () => void;
}

function ClawHubDetail({ slug, reference, onInstalled }: ClawHubDetailProps): VNode {
	const info = useSignal<ClawHubSkillInfo | null>(null);
	const scan = useSignal<ScanData | null>(null);
	const loading = useSignal(true);
	const error = useSignal<string | null>(null);
	const installing = useSignal(false);
	const installed = useSignal(false);

	// Fetch info + scan in parallel on mount (once only).
	const fetched = useRef(false);
	useEffect(() => {
		if (fetched.current) return;
		fetched.current = true;
		Promise.all([sendRpc("skills.clawhub.info", { reference }), sendRpc("skills.clawhub.scan", { reference })])
			.then(([infoRes, scanRes]) => {
				loading.value = false;
				if (infoRes?.ok) info.value = infoRes.payload as ClawHubSkillInfo;
				else error.value = infoRes?.error?.message || t("skills:clawhub.loadFailed");
				if (scanRes?.ok) {
					const p = scanRes.payload as { security?: ScanData } | undefined;
					if (p?.security) scan.value = p.security;
				}
			})
			.catch(() => {
				loading.value = false;
				error.value = t("skills:clawhub.loadFailed");
			});
	}, [reference]);

	async function doInstall(): Promise<void> {
		installing.value = true;
		try {
			const res = await sendRpc("skills.clawhub.install", { reference });
			if (res?.ok) {
				installed.value = true;
				showToast(t("skills:clawhub.installedToast"), "success");
				onInstalled();
			} else {
				error.value = res?.error?.message || t("skills:clawhub.installFailed");
			}
		} finally {
			installing.value = false;
		}
	}

	const owner = info.value?.owner?.handle || "_";
	return (
		<div className="flex flex-col gap-3 pt-2">
			{loading.value ? <Loading /> : null}
			{error.value ? <Notice tone="error">{error.value}</Notice> : null}
			{info.value ? <ClawHubFacts info={info.value} scan={scan.value} /> : null}
			<Actions>
				<ButtonLink size="sm" external href={`https://clawhub.ai/${owner}/${slug}`}>
					ClawHub
				</ButtonLink>
				{installed.value ? (
					<Badge tone="ok">{t("skills:installedBadge")}</Badge>
				) : (
					<Button
						size="sm"
						variant="primary"
						busy={installing.value}
						disabled={loading.value}
						onClick={() => {
							doInstall().catch(console.error);
						}}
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
function Counts({ stars, downloads, installsAllTime: installs }: CountsProps): VNode | null {
	const parts = [
		stars ? t("skills:clawhub.stars", { count: stars, value: formatCompact(stars) }) : "",
		downloads ? t("skills:clawhub.downloads", { count: downloads, value: formatCompact(downloads) }) : "",
		installs ? t("skills:clawhub.installs", { count: installs, value: formatCompact(installs) }) : "",
	].filter(Boolean);
	return parts.length ? <div className="text-small text-ink-muted">{parts.join(" · ")}</div> : null;
}

function ResultRow({ result, onInstalled }: { result: ClawHubResult; onInstalled: () => void }): VNode {
	const expanded = useSignal(false);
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
					<Counts stars={result.stars} downloads={result.downloads} />
				</>
			}
			trailing={result.updatedAt ? formatRelative(result.updatedAt) : undefined}
			expanded={expanded.value}
			onSelect={() => {
				expanded.value = !expanded.value;
			}}
		>
			{expanded.value ? (
				<ClawHubDetail slug={result.slug} reference={result.installRef || result.slug} onInstalled={onInstalled} />
			) : null}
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
		sendRpc("skills.clawhub.search", { query: trimmedQuery }, CLAWHUB_SEARCH_TIMEOUT_MS)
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
				const message = res?.error?.message || t("skills:clawhub.searchFailed");
				results.value = [];
				error.value = message;
				console.error("ClawHub search failed", { query: trimmedQuery, error: res?.error });
				showToast(message, "error");
			})
			.catch((cause: unknown) => {
				if (generation !== searchGeneration.current) return;
				searching.value = false;
				searched.value = true;
				results.value = [];
				const message = cause instanceof Error ? cause.message : t("skills:clawhub.searchFailed");
				error.value = message;
				console.error("ClawHub search failed", { query: trimmedQuery, cause });
				showToast(message, "error");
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
				<Notice tone="error">{t("skills:clawhub.searchFailedWith", { error: error.value })}</Notice>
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
