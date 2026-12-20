import type { VNode } from "preact";
import { RichText } from "../../components/RichText";
import { formatList } from "../../format";
import { t } from "../../i18n";
import { ImportSource } from "./ImportSource";

interface HermesScan {
	detected?: boolean;
	home_dir?: string;
	has_credentials?: boolean;
	credentials_count?: number;
	skills_count?: number;
	has_memory?: boolean;
	memory_files?: string[];
}

export function HermesImportSection(): VNode {
	return (
		<ImportSource<HermesScan, "credentials" | "skills" | "memory">
			product="Hermes"
			detectMethod="hermes.detect"
			importMethod="hermes.import"
			intro={(scan) => <RichText text={t("settings:importer.introAt", { product: "Hermes", path: scan.home_dir })} />}
			choices={(scan) => [
				{
					key: "credentials",
					title: t("settings:importer.cat.credentials"),
					icon: "key",
					available: !!scan.has_credentials,
					detail: scan.credentials_count
						? t("settings:importer.providersCount", { count: scan.credentials_count })
						: undefined,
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
					available: !!scan.has_memory,
					detail: formatList(scan.memory_files || []) || undefined,
				},
			]}
		/>
	);
}
