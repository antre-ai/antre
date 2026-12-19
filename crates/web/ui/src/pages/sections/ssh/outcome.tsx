// What came of the last action of the SSH page, said where the action was started.

import type { RefObject, VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { FormMessage } from "../../../components/ui/Notice";
import type { Failure } from "../refusal";

/** A form, the button that scans a host key, or one row. */
export type SshPlace = "generate" | "import" | "target" | "scan" | `key:${number}` | `target:${number}`;

export type SshField = "generateName" | "importName" | "privateKey" | "label" | "host" | "port" | "key";

export interface Outcome {
	place: SshPlace;
	success?: string;
	failure?: Failure;
	/** A field to correct, with the reason. */
	wrong?: { field: SshField; reason: string };
}

interface OutcomeMessageProps {
	outcome: Outcome | null;
	place: SshPlace;
}

export function OutcomeMessage({ outcome, place }: OutcomeMessageProps): VNode {
	const here = outcome?.place === place ? outcome : null;
	return <FormMessage error={here?.failure && (here.failure.reason || here.failure.title)} success={here?.success} />;
}

export function wrongReason(outcome: Outcome | null, field: SshField): string | undefined {
	return outcome?.wrong?.field === field ? outcome.wrong.reason : undefined;
}

/** For a form longer than the window: goes to the field to correct after each refusal. */
export function useWrongField(outcome: Outcome | null): RefObject<HTMLFormElement | null> {
	const form = useRef<HTMLFormElement>(null);
	useEffect(() => {
		if (outcome?.wrong) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
	}, [outcome]);
	return form;
}
