// The frame and the setup instructions shared by the dialogs of the channels.

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { FormMessage } from "../../components/ui/Notice";
import { Steps } from "../../components/ui/Steps";
import { t } from "../../i18n";
import { type FormErrors, FormErrorsContext } from "./form-errors";

/** Brings the field at fault on screen, out of the folded part it may be in, and puts the cursor in it. */
function showField(form: HTMLElement | null, field: string): void {
	const control = form?.querySelector<HTMLElement>(`[data-field="${field}"]`);
	if (!control) return;
	const folded = control.closest("details");
	if (folded) folded.open = true;
	control.focus();
	control.scrollIntoView({ block: "center" });
}

interface ChannelDialogProps {
	open: boolean;
	title: string;
	subtitle?: ComponentChildren;
	/** The main action. Follows what is under way: "Connecting…". */
	submitLabel: string;
	busy: boolean;
	errors: FormErrors;
	onClose: () => void;
	onSubmit: () => void;
	children: ComponentChildren;
}

/** A form that adds or changes a channel. */
export function ChannelDialog({
	open,
	title,
	subtitle,
	submitLabel,
	busy,
	errors,
	onClose,
	onSubmit,
	children,
}: ChannelDialogProps): VNode {
	const formRef = useRef<HTMLDivElement>(null);
	const problem = errors.problem.value;

	// What was wrong last time is not news when the form opens again.
	useEffect(() => {
		if (open) errors.clear();
	}, [open, errors]);

	useEffect(() => {
		if (problem) showField(formRef.current, problem.field);
	}, [problem]);

	return (
		<Dialog
			open={open}
			onClose={onClose}
			title={title}
			subtitle={subtitle}
			onSubmit={onSubmit}
			footer={
				<>
					<FormMessage
						error={errors.refusal.value}
						className="min-w-0 flex-1 basis-40 max-md:order-last max-md:basis-auto"
					/>
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<Button type="submit" variant="primary" busy={busy}>
						{submitLabel}
					</Button>
				</>
			}
		>
			<div ref={formRef} className="contents">
				<FormErrorsContext.Provider value={errors}>{children}</FormErrorsContext.Provider>
			</div>
		</Dialog>
	);
}

interface GuideTextProps {
	text: string;
	/** Where the tags of the text that are links lead: `{ link: "https://…" }`. */
	links?: Record<string, string>;
}

/** A sentence of the instructions. */
export function GuideText({ text, links = {} }: GuideTextProps): VNode {
	const tags = Object.fromEntries(
		Object.entries(links).map(([tag, href]) => [
			tag,
			(children: ComponentChildren, key: number) => (
				<ExternalLink key={key} href={href}>
					{children}
				</ExternalLink>
			),
		]),
	);
	return <RichText text={text} tags={tags} />;
}

interface GuideStepsProps {
	steps: ReadonlyArray<string | GuideTextProps>;
}

/** What to do on the side of the service, in order. */
export function GuideSteps({ steps }: GuideStepsProps): VNode {
	return (
		<Steps
			steps={steps.map((step) => {
				const { text, links } = typeof step === "string" ? { text: step } : step;
				// The first-time setup shows some of the same texts, with their number typed in them.
				return <GuideText key={text} text={text.replace(/^\d+\.\s*/, "")} links={links} />;
			})}
		/>
	);
}
