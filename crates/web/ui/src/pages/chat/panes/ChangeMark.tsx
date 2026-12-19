import type { VNode } from "preact";
import { tipAttributes } from "../../../components/ui/Tooltip";
import { useTranslation } from "../../../i18n";
import type { Change } from "./git/api";

export type MarkedChange = Change | "untracked";

const LETTERS: Record<MarkedChange, string> = {
	modified: "M",
	added: "A",
	deleted: "D",
	renamed: "R",
	copied: "C",
	typeChanged: "T",
	unmerged: "U",
	untracked: "?",
};

/** What happened to a file, in the lists of the panes: the letter git uses, a colour, and the word for screen readers. */
export function ChangeMark({ change }: { change: MarkedChange }): VNode {
	const { t } = useTranslation("git");
	const word = t(change === "untracked" ? "untracked" : `change_${change}`);
	return (
		<span className={`change-mark change-mark--${change}`} {...tipAttributes(word, word)}>
			<span aria-hidden="true">{LETTERS[change]}</span>
			<span className="sr-only">{word}</span>
		</span>
	);
}
