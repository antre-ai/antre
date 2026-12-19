import type { VNode } from "preact";
import { Button } from "../../../components/ui/Button";
import { classNames } from "../../../components/ui/class-names";
import { Icon, type IconName } from "../../../components/ui/Icon";
import { List, ListRow, type ListRowProps } from "../../../components/ui/List";

interface ChatCardProps
	extends Pick<ListRowProps, "title" | "meta" | "badges" | "pressed" | "expanded" | "actions" | "children"> {
	icon: IconName;
	testId: string;
	onSelect: () => void;
	/** What a click on the card does, written at its end. */
	action?: string;
}

/** Something the agent made, in the thread: a design, a preview, a 3D model. The whole card acts. */
export function ChatCard({ icon, testId, action, actions, ...row }: ChatCardProps): VNode {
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
					actions={
						actions || action ? (
							<>
								{actions}
								{action ? (
									<span className="an-type-label">
										{/* The keyboard has the title of the card, which does the same. */}
										<Button variant="link" tabIndex={-1} onClick={row.onSelect}>
											{action}
										</Button>
									</span>
								) : null}
							</>
						) : undefined
					}
				/>
			</List>
		</div>
	);
}
