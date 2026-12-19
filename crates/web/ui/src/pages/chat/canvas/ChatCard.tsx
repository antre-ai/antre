import type { VNode } from "preact";
import { classNames } from "../../../components/ui/class-names";
import { Icon, type IconName } from "../../../components/ui/Icon";
import { List, ListRow, type ListRowProps } from "../../../components/ui/List";

interface ChatCardProps
	extends Pick<
		ListRowProps,
		"title" | "meta" | "trailing" | "pressed" | "expanded" | "actions" | "onSelect" | "children"
	> {
	icon: IconName;
	testId: string;
}

/** Something the agent made, in the thread: a design, a preview, a 3D model. The whole card acts. */
export function ChatCard({ icon, testId, ...row }: ChatCardProps): VNode {
	return (
		<div className={classNames("artifact-card", row.pressed && "is-active")} data-testid={testId}>
			<List>
				<ListRow
					{...row}
					leading={
						<span className="artifact-card__icon" aria-hidden="true">
							<Icon name={icon} />
						</span>
					}
				/>
			</List>
		</div>
	);
}
