import type { VNode } from "preact";
import { RichText } from "../../components/RichText";
import { formatList } from "../../format";
import { t } from "../../i18n";
import { ChannelType } from "../../types";
import { ImportSource } from "./ImportSource";

interface OpenClawScan {
	detected?: boolean;
	home_dir?: string;
	telegram_accounts?: number;
	discord_accounts?: number;
	signal_accounts?: number;
	unsupported_channels?: string[];
	identity_available?: boolean;
	providers_available?: boolean;
	skills_count?: number;
	memory_available?: boolean;
	memory_files_count?: number;
	channels_available?: boolean;
	sessions_count?: number;
}

function channelsDetail(scan: OpenClawScan): string | undefined {
	const accounts: [string, number | undefined][] = [
		["Telegram", scan.telegram_accounts],
		["Discord", scan.discord_accounts],
		["Signal", scan.signal_accounts],
	];
	const parts = accounts
		.filter(([, count]) => Number(count) > 0)
		.map(([platform, count]) => t("settings:importer.accountsCount", { count: Number(count), platform }));
	return formatList(parts) || undefined;
}

function unsupportedChannels(scan: OpenClawScan): string | null {
	const channels = (scan.unsupported_channels || []).filter(
		(channel) => String(channel).toLowerCase() !== ChannelType.Discord,
	);
	return channels.length > 0 ? t("settings:importer.unsupportedChannels", { list: formatList(channels) }) : null;
}

export function OpenClawImportSection(): VNode {
	return (
		<ImportSource<OpenClawScan, "identity" | "providers" | "skills" | "memory" | "channels" | "sessions">
			product="OpenClaw"
			detectMethod="openclaw.scan"
			importMethod="openclaw.import"
			intro={(scan) => (
				<>
					<RichText text={t("settings:importer.introAt", { product: "OpenClaw", path: scan.home_dir })} />{" "}
					{t("settings:importer.keepBoth")}
				</>
			)}
			unsupported={unsupportedChannels}
			choices={(scan) => [
				{
					key: "identity",
					title: t("settings:importer.cat.identity"),
					icon: "user",
					available: !!scan.identity_available,
				},
				{
					key: "providers",
					title: t("settings:importer.cat.providers"),
					icon: "key",
					available: !!scan.providers_available,
				},
				{
					key: "skills",
					title: t("settings:importer.cat.skills"),
					icon: "spark",
					available: (scan.skills_count || 0) > 0,
					detail: t("settings:importer.skillsCount", { count: scan.skills_count || 0 }),
				},
				{
					key: "memory",
					title: t("settings:importer.cat.memory"),
					icon: "brain",
					available: !!scan.memory_available,
					detail: t("settings:importer.memoryFilesCount", { count: scan.memory_files_count || 0 }),
				},
				{
					key: "channels",
					title: t("settings:importer.cat.channels"),
					icon: "plug",
					available: !!scan.channels_available,
					detail: channelsDetail(scan),
				},
				{
					key: "sessions",
					title: t("settings:importer.cat.sessions"),
					icon: "chat",
					available: (scan.sessions_count || 0) > 0,
					detail: t("settings:importer.sessionsCount", { count: scan.sessions_count || 0 }),
				},
			]}
		/>
	);
}
