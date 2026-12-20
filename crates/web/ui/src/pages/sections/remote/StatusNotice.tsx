// Apart from `RemoteParts`: the first setup uses it, and must not load the router of the app.

import type { ComponentChildren, VNode } from "preact";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { RetryNotice } from "../../../components/ui/Failures";
import { Notice } from "../../../components/ui/Notice";
import { t } from "../../../i18n";
import type { StatusReader } from "./remote-status";

/** The tools answer with the page that fixes the problem, such as the one that turns Funnel on. */
export function linkedText(text: string): ComponentChildren[] {
	return text
		.split(/(https?:\/\/[^\s]+)/g)
		.filter(Boolean)
		.map((part, index) =>
			/^https?:\/\//.test(part) ? (
				<ExternalLink key={index} href={part} className="break-all">
					{part}
				</ExternalLink>
			) : (
				part
			),
		);
}

export interface StatusNoticeProps {
	/** "Tailscale", as its tab is called. */
	service: string;
	reader: StatusReader<object>;
}

/** Why nobody knows whether the service is on. */
export function StatusNotice({ service, reader }: StatusNoticeProps): VNode | null {
	const { failure, loading, refresh } = reader;
	if (!failure) return null;
	if (failure.notBuilt) return <Notice tone="error">{failure.reason}</Notice>;
	return (
		<RetryNotice
			title={t("settings:remote.statusFailed", { service })}
			retrying={loading}
			onRetry={() => void refresh()}
		>
			<span className="whitespace-pre-line">{linkedText(failure.reason)}</span>
		</RetryNotice>
	);
}
