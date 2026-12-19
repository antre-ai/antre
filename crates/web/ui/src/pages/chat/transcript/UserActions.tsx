// ── Actions on a user message ───────────────────────────────

import { CopyButton } from "../../../components/ui/CopyButton";
import { IconButton } from "../../../components/ui/IconButton";
import { t, useTranslation } from "../../../i18n";
import { sessionStore } from "../../../stores/session-store";
import { reportEditError } from "../EditDialog";
import { editFrom, editTarget, fetchRewindPoints, filesChangedFrom, pointForUserItem } from "../rewind";
import { userMessageMenu } from "./message-menu";
import type { UserItem } from "./model";

interface UserActionsProps {
	item: UserItem;
	sessionKey: string;
}

export async function resolvePoint(item: UserItem, sessionKey: string) {
	const points = await fetchRewindPoints(sessionKey);
	const point = pointForUserItem(item, points);
	if (!point) throw new Error(t("chat:edit.notSaved"));
	return { point, points };
}

/**
 * Edit this user message. With no file changed since, there is nothing to
 * choose: its text goes straight back to the composer. Otherwise the edit
 * dialog asks what to rewind.
 */
export async function openEditFor(item: UserItem, sessionKey: string): Promise<void> {
	try {
		const { point, points } = await resolvePoint(item, sessionKey);
		if (filesChangedFrom(point, points)) editTarget.value = { sessionKey, point, points };
		else await editFrom(sessionKey, point, points, "conversation");
	} catch (err) {
		reportEditError(err);
	}
}

/** The message's menu items as icon buttons, always visible under the bubble. */
export function UserActions({ item, sessionKey }: UserActionsProps) {
	useTranslation("chat");
	const replying = sessionStore.getByKey(sessionKey)?.replying.value === true;
	const { items } = userMessageMenu(item, sessionKey);
	return (
		<div className="msg-action-bar" data-testid="message-actions">
			{items.map((entry) =>
				entry.id === "copy" ? (
					<CopyButton key={entry.id} iconOnly text={item.text} label={entry.label} />
				) : (
					<IconButton
						key={entry.id}
						icon={entry.icon}
						label={entry.label}
						disabledReason={entry.id === "edit" && replying ? t("chat:edit.stopFirst") : undefined}
						onClick={() => entry.onSelect?.()}
					/>
				),
			)}
		</div>
	);
}
