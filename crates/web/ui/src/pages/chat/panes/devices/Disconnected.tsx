import type { VNode } from "preact";
import { Button } from "../../../../components/ui/Button";
import type { IconName } from "../../../../components/ui/Icon";
import { EmptyState } from "../../../../components/ui/States";
import { useTranslation } from "../../../../i18n";

interface DisconnectedProps {
	icon: IconName;
	onReconnect: () => void;
}

/** In place of a live picture whose connection was lost. */
export function Disconnected({ icon, onReconnect }: DisconnectedProps): VNode {
	const { t } = useTranslation("panes");
	return (
		<EmptyState
			icon={icon}
			title={t("devices.disconnected")}
			action={
				<Button size="sm" variant="primary" icon="refresh" onClick={onReconnect}>
					{t("devices.reconnect")}
				</Button>
			}
		/>
	);
}
