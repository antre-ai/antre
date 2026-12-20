// What the server could not do while it deleted a channel or an MCP server. The thing is gone all the same, so its row
// cannot say it: the page does, until the user has read it.

import type { Signal } from "@preact/signals";
import type { VNode } from "preact";
import { t } from "../i18n";
import { Notice } from "./ui/Notice";

/** The server tries for some seconds to log out of the service before it answers. */
export const REMOVAL_TIMEOUT_MS = 30_000;

/** `RemovalWarning` in `crates/channels/src/removal.rs`. The message is in English. */
export interface RemovalWarning {
	code: string;
	message: string;
}

export interface RemovalAnswer {
	warnings?: RemovalWarning[];
}

interface Removed {
	/** Two channels can have the same name. */
	id: string;
	name: string;
}

export interface PartialRemoval extends Removed {
	/** What is left and what to do about it. */
	texts: string[];
	/** The words of the server: the paths, the reason of a failure. */
	details: string;
}

/** Adds to `removals` what is left of `removed`, if anything is. `textOf` translates the codes that it knows. */
export function noteRemoval(
	removals: Signal<PartialRemoval[]>,
	removed: Removed,
	answer: RemovalAnswer | undefined,
	textOf: (code: string) => string | undefined,
): boolean {
	const warnings = answer?.warnings ?? [];
	// A second removal finds nothing left to say: what the first one said still holds.
	if (warnings.length === 0) return false;
	const texts = new Set(warnings.map(({ code, message }) => textOf(code) ?? message));
	const details = warnings.filter(({ code }) => textOf(code)).map(({ message }) => message);
	const others = removals.value.filter(({ id }) => id !== removed.id);
	removals.value = [...others, { ...removed, texts: [...texts], details: details.join("\n") }];
	return true;
}

interface RemovalNoticesProps {
	removals: Signal<PartialRemoval[]>;
	/** The ids of what the page lists: nothing is said of what has come back. */
	listed: string[];
}

export function RemovalNotices({ removals, listed }: RemovalNoticesProps): VNode {
	const gone = removals.value.filter(({ id }) => !listed.includes(id));
	return (
		<div aria-live="polite" className="flex flex-col gap-2 empty:absolute">
			{gone.map((removal) => (
				<Notice
					key={removal.id}
					tone="warn"
					title={t("common:removal.incomplete", { name: removal.name })}
					details={removal.details}
					onDismiss={() => {
						removals.value = removals.value.filter((other) => other !== removal);
					}}
				>
					{removal.texts.map((text) => (
						<p key={text}>{text}</p>
					))}
				</Notice>
			))}
		</div>
	);
}
