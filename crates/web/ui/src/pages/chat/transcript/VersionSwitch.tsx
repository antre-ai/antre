// ── "< 2/3 >" under a message that has earlier versions ─────

import { IconButton } from "../../../components/ui/IconButton";
import { useTranslation } from "../../../i18n";
import { withReason } from "../../../refusal";
import { sessionStore } from "../../../stores/session-store";
import { showToast } from "../../../ui";
import { askVersionFiles, groupForUserItem, switchVersion, versionGroups } from "../versions";
import type { UserItem } from "./model";

interface VersionSwitchProps {
	item: UserItem;
	sessionKey: string;
}

export function VersionSwitch({ item, sessionKey }: VersionSwitchProps) {
	const { t } = useTranslation("chat");
	const state = versionGroups.value;
	if (!state || state.sessionKey !== sessionKey) return null;
	const group = groupForUserItem(item, state.groups);
	if (!group) return null;
	const index = group.positions.indexOf(group.active);
	const count = group.positions.length;
	const replying = sessionStore.getByKey(sessionKey)?.replying.value === true;
	const go = (offset: number) => {
		const position = group.positions[index + offset];
		if (position === undefined) return;
		// Without a file written by the agent there is nothing to choose.
		const fileMode: Promise<"restore" | "keep" | null> = state.filesChanged
			? askVersionFiles()
			: Promise.resolve("keep");
		fileMode
			.then((mode) => {
				if (!mode) return;
				return switchVersion(sessionKey, group.anchor, position, mode);
			})
			.catch((cause: unknown) => showToast(withReason(t("versions.failed"), cause), "error"));
	};
	const blocked = replying ? t("versions.stopFirst") : undefined;
	return (
		<fieldset className="msg-version-switch" aria-label={t("versions.label")}>
			<IconButton
				icon="chevron-left"
				label={t("versions.previous")}
				disabledReason={blocked}
				disabled={index <= 0}
				onClick={() => go(-1)}
			/>
			<span className="msg-version-count">{t("versions.count", { current: index + 1, total: count })}</span>
			<IconButton
				icon="chevron-right"
				label={t("versions.next")}
				disabledReason={blocked}
				disabled={index >= count - 1}
				onClick={() => go(1)}
			/>
		</fieldset>
	);
}
