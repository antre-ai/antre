import type { VNode } from "preact";
import { settingsPath } from "../routes";
import { RichText } from "./RichText";
import { ButtonLink } from "./ui/Button";

interface SettingsHintProps {
	/** Translated sentence whose `<link>` names the page. */
	text: string;
	/** The section of the settings the link opens. */
	section: string;
}

/** A sentence that sends to another page of the settings. */
export function SettingsHint({ text, section }: SettingsHintProps): VNode {
	return (
		<RichText
			text={text}
			tags={{
				link: (children, key) => (
					<ButtonLink key={key} variant="link" href={settingsPath(section)}>
						{children}
					</ButtonLink>
				),
			}}
		/>
	);
}
