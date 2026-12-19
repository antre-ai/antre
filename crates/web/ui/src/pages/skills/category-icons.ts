import type { IconName } from "../../components/ui/Icon";

const CATEGORY_ICONS: Record<string, IconName> = {
	apple: "smartphone",
	audio: "waveform",
	"autonomous-ai-agents": "agent",
	creative: "palette",
	"data-science": "activity",
	devops: "server",
	dogfood: "wrench",
	email: "at",
	gaming: "puzzle",
	github: "pull-request",
	media: "image",
	messaging: "chat",
	mlops: "brain",
	"note-taking": "edit",
	productivity: "list-check",
	research: "book",
	"smart-home": "plug",
	"social-media": "users",
	"software-development": "code",
};

export function categoryIcon(name: string): IconName {
	return CATEGORY_ICONS[name] ?? "box";
}
