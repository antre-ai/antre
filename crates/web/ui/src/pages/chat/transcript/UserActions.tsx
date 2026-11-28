// ── Actions on a user message ───────────────────────────────

import { MenuButton } from "../../../components/ContextMenu";
import { t, useTranslation } from "../../../i18n";
import { sessionStore } from "../../../stores/session-store";
import { reportEditError } from "../EditDialog";
import { editTarget, fetchRewindPoints, pointForUserItem } from "../rewind";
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

/** Open the edit dialog for this user message. */
export async function openEditFor(item: UserItem, sessionKey: string): Promise<void> {
	try {
		const { point, points } = await resolvePoint(item, sessionKey);
		editTarget.value = { sessionKey, point, points };
	} catch (err) {
		reportEditError(err);
	}
}

export function UserActions({ item, sessionKey }: UserActionsProps) {
	const { t: chatT } = useTranslation("chat");
	const replying = sessionStore.getByKey(sessionKey)?.replying.value === true;
	return (
		<div className="msg-user-actions">
			<MenuButton label={chatT("a11y.moreActions")} getMenu={() => userMessageMenu(item, sessionKey)} />
			<button
				type="button"
				className="msg-action-btn"
				title={replying ? chatT("edit.stopFirst") : chatT("edit.buttonTitle")}
				aria-label={chatT("edit.title")}
				disabled={replying}
				onClick={() => void openEditFor(item, sessionKey)}
			>
				<span className="icon icon-sm icon-pencil" aria-hidden="true" />
			</button>
		</div>
	);
}
