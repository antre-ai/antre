// The frame and the setup instructions shared by the dialogs of the channels.

import type { ComponentChildren, VNode } from "preact";
import { RichText } from "../../components/RichText";
import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import { ExternalLink } from "../../components/ui/ExternalLink";
import { FormMessage } from "../../components/ui/Notice";
import { Steps } from "../../components/ui/Steps";
import { t } from "../../i18n";

interface ChannelDialogProps {
	open: boolean;
	title: string;
	subtitle?: ComponentChildren;
	/** The main action. Follows what is under way: "Connecting…". */
	submitLabel: string;
	busy: boolean;
	/** Why the form was refused. */
	error: string;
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
	error,
	onClose,
	onSubmit,
	children,
}: ChannelDialogProps): VNode {
	return (
		<Dialog
			open={open}
			onClose={onClose}
			title={title}
			subtitle={subtitle}
			onSubmit={onSubmit}
			footer={
				<>
					<FormMessage error={error} className="min-w-0 flex-1 basis-40 max-md:order-last max-md:basis-auto" />
					<Button onClick={onClose}>{t("common:actions.cancel")}</Button>
					<Button type="submit" variant="primary" busy={busy}>
						{submitLabel}
					</Button>
				</>
			}
		>
			{children}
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
