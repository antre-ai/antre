import type { VNode } from "preact";
import { Icon } from "../../components/ui/Icon";
import { ChannelType } from "../../types";

const MARKED = new Set<string>([
	ChannelType.Telegram,
	ChannelType.WhatsApp,
	ChannelType.MsTeams,
	ChannelType.Discord,
	ChannelType.Slack,
	ChannelType.Matrix,
	ChannelType.Nostr,
	ChannelType.Signal,
]);

interface ChannelMarkProps {
	type: string;
}

/** The logo of the service, in the colour of the text around it. The icon set of the library has no brand. */
export function ChannelMark({ type }: ChannelMarkProps): VNode {
	if (!MARKED.has(type)) return <Icon name="chat" />;
	return <span className="channel-mark" data-channel={type} aria-hidden="true" />;
}
