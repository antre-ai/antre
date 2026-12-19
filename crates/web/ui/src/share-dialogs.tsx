// Sharing a session: who may open the link, then the link when the browser could not copy it.

import { signal } from "@preact/signals";
import type { VNode } from "preact";
import { Badge } from "./components/ui/Badge";
import { Button, ButtonLink } from "./components/ui/Button";
import { CopyField } from "./components/ui/CopyButton";
import { Dialog } from "./components/ui/Dialog";
import { List, ListRow } from "./components/ui/List";
import { Notice } from "./components/ui/Notice";
import { t } from "./i18n";
import { copyToClipboard } from "./ui";

export type ShareVisibility = "public" | "private";

const visibilityRequest = signal<((visibility: ShareVisibility | null) => void) | null>(null);

/** Null when cancelled. */
export function shareVisibilityDialog(): Promise<ShareVisibility | null> {
	return new Promise((resolve) => {
		visibilityRequest.value = resolve;
	});
}

function ShareVisibilityDialog(): VNode | null {
	const resolve = visibilityRequest.value;
	if (!resolve) return null;
	const close = (visibility: ShareVisibility | null): void => {
		visibilityRequest.value = null;
		resolve(visibility);
	};
	return (
		<Dialog
			open
			onClose={() => close(null)}
			title={t("chat:share.title")}
			footer={<Button onClick={() => close(null)}>{t("common:actions.cancel")}</Button>}
		>
			<p>{t("chat:share.hint")}</p>
			<Notice tone="warn">{t("chat:share.redactionWarning")}</Notice>
			<List>
				<ListRow
					title={t("chat:share.publicLink")}
					leading="globe"
					badges={<Badge tone="warn">{t("chat:share.publicBadge")}</Badge>}
					data-share-visibility="public"
					onSelect={() => close("public")}
				/>
				<ListRow
					title={t("chat:share.privateLink")}
					leading="lock"
					badges={<Badge>{t("chat:share.privateBadge")}</Badge>}
					data-share-visibility="private"
					onSelect={() => close("private")}
				/>
			</List>
		</Dialog>
	);
}

interface ShareLink {
	url: string;
	visibility: string;
	resolve: () => void;
}

const shareLink = signal<ShareLink | null>(null);

/** Shows the link to copy by hand. Ends when the dialog closes. */
export function shareLinkDialog(url: string, visibility: string): Promise<void> {
	return new Promise((resolve) => {
		shareLink.value = { url, visibility, resolve };
	});
}

function ShareLinkDialog(): VNode | null {
	const link = shareLink.value;
	if (!link) return null;
	const close = (): void => {
		shareLink.value = null;
		link.resolve();
	};
	const copy = async (): Promise<void> => {
		if (await copyToClipboard(link.url, t("chat:share.linkCopied"))) close();
	};
	return (
		<Dialog
			open
			onClose={close}
			title={t("chat:share.linkReady")}
			data-share-link-modal="true"
			footer={
				<>
					<Button onClick={close} data-share-link-close="true">
						{t("common:actions.close")}
					</Button>
					<ButtonLink href={link.url} external data-share-link-open="true">
						{t("common:actions.openLink")}
					</ButtonLink>
					<Button variant="primary" onClick={() => void copy()} data-share-link-copy="true">
						{t("common:actions.copyLink")}
					</Button>
				</>
			}
		>
			<p>{t(link.visibility === "private" ? "chat:share.privateHint" : "chat:share.publicHint")}</p>
			<CopyField label={t("chat:share.linkReady")} value={link.url} data-share-link-input="true" />
		</Dialog>
	);
}

export function ShareDialogs(): VNode {
	return (
		<>
			<ShareVisibilityDialog />
			<ShareLinkDialog />
		</>
	);
}
