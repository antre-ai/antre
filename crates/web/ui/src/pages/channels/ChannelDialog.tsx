// The frame and the setup instructions shared by the dialogs of the channels.

import type { ComponentChildren, VNode } from "preact";
import { useEffect } from "preact/hooks";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import { ExternalLink } from "../../components/ui/ExternalLink";
import type { FormErrors } from "../../components/ui/form-errors";
import { FormMessage } from "../../components/ui/Notice";
import { Steps } from "../../components/ui/Steps";
import { t } from "../../i18n";
import { FormErrorsContext } from "./ChannelFields";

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
	// What was wrong last time is not news when the form opens again.
	useEffect(() => {
		if (open) errors.clear();
	}, [open]);

	return (
		<Dialog
			open={open}
			onClose={onClose}
			title={title}
			subtitle={subtitle}
			onSubmit={onSubmit}
			message={<FormMessage error={errors.refusal} />}
			footer={
				<>
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<Button type="submit" variant="primary" busy={busy}>
						{submitLabel}
					</Button>
				</>
			}
		>
			<FormErrorsContext.Provider value={errors}>{children}</FormErrorsContext.Provider>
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

export interface GuideStepsProps {
	steps: ReadonlyArray<string | VNode | GuideTextProps>;
}

/** What to do on the side of the service, in order. */
export function GuideSteps({ steps }: GuideStepsProps): VNode {
	return (
		<Steps
			steps={steps.map((step) => {
				if (typeof step !== "string" && !("text" in step)) return step;
				const { text, links } = typeof step === "string" ? { text: step } : step;
				return <GuideText key={text} text={text} links={links} />;
			})}
		/>
	);
}
