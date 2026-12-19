import type { VNode } from "preact";
import { IconButton } from "./components/ui/IconButton";

interface PlayButtonOptions {
	playing: boolean;
	/** Names of the button, which only shows an icon. */
	labels: { play: string; pause: string };
	onClick: () => void;
}

export function playButton({ playing, labels, onClick }: PlayButtonOptions): VNode {
	return (
		<IconButton
			icon={playing ? "pause" : "play"}
			label={playing ? labels.pause : labels.play}
			size="md"
			onClick={onClick}
		/>
	);
}
