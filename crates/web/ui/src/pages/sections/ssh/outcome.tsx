// What came of the last action of the SSH page, said where the action was started.

import type { VNode } from "preact";
import { FormMessage } from "../../../components/ui/Notice";

/** A form, the button that scans a host key, or one row. */
export type SshPlace = "generate" | "import" | "target" | "scan" | `key:${number}` | `target:${number}`;

export interface Outcome {
	place: SshPlace;
	success?: string;
	refused?: { failed: string; reason: string };
}

interface OutcomeMessageProps {
	outcome: Outcome | null;
	place: SshPlace;
}

export function OutcomeMessage({ outcome, place }: OutcomeMessageProps): VNode {
	const here = outcome?.place === place ? outcome : null;
	return <FormMessage error={here?.refused?.failed} reason={here?.refused?.reason} success={here?.success} />;
}
