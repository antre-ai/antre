import type { VNode } from "preact";
import { channelStoragePath } from "../../channel-utils";
import { RichText } from "../../components/RichText";
import { CopyButton } from "../../components/ui/CopyButton";
import { Disclosure } from "../../components/ui/Disclosure";
import { PathText } from "../../components/ui/PathText";
import { t } from "../../i18n";

/** Where the channels added in the interface are kept, for those who edit `antre.toml` by hand. */
export function ChannelStorage(): VNode {
	const path = channelStoragePath();
	return (
		<Disclosure label={t("channels:page.storageTitle")} className="text-sm text-ink-muted">
			<p>{t("channels:page.storageText")}</p>
			<div className="flex min-w-0 items-center gap-1">
				<PathText path={path} className="font-code" />
				<CopyButton iconOnly text={path} label={t("channels:page.copyStoragePath")} />
			</div>
			<p>
				<RichText text={t("channels:page.storageOffered")} />
			</p>
		</Disclosure>
	);
}
