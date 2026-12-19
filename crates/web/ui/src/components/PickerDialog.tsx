// A dialog to find one thing and pick it: the command palette, the session to nest another one under.

import type { VNode } from "preact";
import { t } from "../i18n";
import { Dialog, type DialogProps } from "./ui/Dialog";
import { IconButton } from "./ui/IconButton";
import { OptionList, type OptionListProps } from "./ui/OptionList";

interface PickerDialogProps<Value extends string> extends Omit<OptionListProps<Value>, "label" | "className"> {
	title: string;
	size?: DialogProps["size"];
	onClose: () => void;
}

export function PickerDialog<Value extends string>({ title, size, onClose, ...list }: PickerDialogProps<Value>): VNode {
	return (
		<Dialog bare open size={size} title={title} onClose={onClose}>
			<div className="flex md:hidden items-center justify-between pl-3 pb-1">
				<span className="font-display text-body font-semibold text-ink-strong" aria-hidden="true">
					{title}
				</span>
				<IconButton icon="x" label={t("common:actions.close")} onClick={onClose} />
			</div>
			{/* Of one height, so that the field stays in place while the list gets shorter. */}
			<OptionList {...list} label={title} className="max-md:max-h-[75dvh] md:h-112" />
		</Dialog>
	);
}
