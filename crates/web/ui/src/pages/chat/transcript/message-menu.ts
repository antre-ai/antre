// ── Context menus for transcript items ──────────────────────

import type { IconName } from "../../../components/ui/Icon";
import type { MenuItem, MenuSpec } from "../../../components/ui/Menu";
import { sendRpc } from "../../../helpers";
import { t } from "../../../i18n";
import { fetchSessions, switchSession } from "../../../sessions";
import { sessionStore } from "../../../stores/session-store";
import { copyToClipboard, showToast } from "../../../ui";
import { regenerateLastTurn } from "../rewind";
import type { AssistantItem, ToolItem, UserItem } from "./model";
import { transcriptItems } from "./store";
import { toolView } from "./tools/registry";
import { openEditFor, resolvePoint } from "./UserActions";

function replying(sessionKey: string): boolean {
	return sessionStore.getByKey(sessionKey)?.replying.value === true;
}

function copy(text: string): void {
	void copyToClipboard(text, t("chat:menu.copied"), t("chat:menu.copyFailed"));
}

/** Fork the session so it keeps the first `forkPoint` messages, and open the fork. */
async function forkAt(sessionKey: string, forkPoint: number): Promise<void> {
	const res = await sendRpc<{ sessionKey?: string }>("sessions.fork", { key: sessionKey, forkPoint });
	const forkKey = res?.payload?.sessionKey;
	if (!(res?.ok && forkKey)) {
		showToast(res?.error?.message || t("chat:slash.forkFailed"), "error");
		return;
	}
	fetchSessions();
	switchSession(forkKey);
}

/** The entries also show as icon buttons under the message. */
interface MessageMenu extends MenuSpec {
	items: (MenuItem & { icon: IconName })[];
}

export function userMessageMenu(item: UserItem, sessionKey: string): MessageMenu {
	const busy = replying(sessionKey);
	return {
		label: t("chat:menu.message"),
		items: [
			{ id: "copy", label: t("chat:menu.copy"), icon: "copy", onSelect: () => copy(item.text) },
			{
				id: "edit",
				label: t("chat:edit.title"),
				icon: "edit",
				disabled: busy,
				onSelect: () => void openEditFor(item, sessionKey),
			},
			{
				id: "fork",
				label: t("chat:menu.forkHere"),
				icon: "fork",
				onSelect: () => {
					resolvePoint(item, sessionKey)
						.then(({ point }) => forkAt(sessionKey, point.index + 1))
						.catch((err: unknown) =>
							showToast(err instanceof Error ? err.message : t("chat:slash.forkFailed"), "error"),
						);
				},
			},
		],
	};
}

function isLastReply(item: AssistantItem): boolean {
	const replies = transcriptItems.value.filter((entry) => entry.kind === "assistant");
	return replies[replies.length - 1]?.id === item.id;
}

export function assistantMessageMenu(item: AssistantItem, sessionKey: string): MenuSpec {
	const busy = replying(sessionKey);
	return {
		label: t("chat:menu.reply"),
		items: [
			{ id: "copy", label: t("chat:menu.copyMarkdown"), icon: "copy", onSelect: () => copy(item.text) },
			{
				id: "regenerate",
				label: t("chat:menu.regenerate"),
				icon: "refresh",
				disabled: busy || !item.final || !isLastReply(item),
				onSelect: () => {
					regenerateLastTurn(sessionKey).catch((err: unknown) =>
						showToast(err instanceof Error ? err.message : t("chat:msgActions.regenerateFailed"), "error"),
					);
				},
			},
			{
				id: "fork",
				label: t("chat:menu.forkHere"),
				icon: "fork",
				disabled: item.historyIndex === undefined,
				onSelect: () => {
					if (item.historyIndex !== undefined) void forkAt(sessionKey, item.historyIndex + 1);
				},
			},
		],
	};
}

function toolOutputText(item: ToolItem): string {
	const result = item.result;
	if (result && typeof result === "object") {
		const record = result as Record<string, unknown>;
		const parts = [record.stdout, record.stderr, record.content].filter(
			(part): part is string => typeof part === "string",
		);
		if (parts.length) return parts.join("\n");
	}
	if (typeof result === "string") return result;
	return JSON.stringify(result ?? item.error ?? null, null, 2);
}

type ToolCardAction = (item: ToolItem) => MenuItem[];

const toolCardActions: ToolCardAction[] = [];

/** Add entries to every tool card's menu (the side panes' "Show in Files"). */
export function registerToolCardAction(action: ToolCardAction): () => void {
	toolCardActions.push(action);
	return () => {
		const index = toolCardActions.indexOf(action);
		if (index >= 0) toolCardActions.splice(index, 1);
	};
}

export function toolCardMenu(item: ToolItem): MenuSpec {
	const view = toolView(item);
	return {
		label: `${view.verb} ${view.target || ""}`.trim(),
		items: [
			{
				id: "copy-target",
				label: item.name === "exec" ? t("chat:menu.copyCommand") : t("chat:menu.copyTarget"),
				icon: "copy",
				disabled: !view.target,
				onSelect: () => copy(item.name === "exec" ? String(item.args.command || view.target) : view.target || ""),
			},
			{
				id: "copy-output",
				label: t("chat:menu.copyOutput"),
				icon: "file",
				disabled: item.status === "running",
				onSelect: () => copy(toolOutputText(item)),
			},
			{
				id: "copy-args",
				label: t("chat:menu.copyArgs"),
				icon: "code",
				onSelect: () => copy(JSON.stringify(item.args, null, 2)),
			},
			...toolCardActions.flatMap((action) => action(item)),
		],
	};
}
