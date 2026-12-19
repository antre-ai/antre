import type { IconName } from "./components/ui/Icon";

const ARCHIVE = /^(zip|gz|tgz|tar|7z|rar)$/;
const CODE = /^(json|xml|ya?ml|toml|html?|css|[jt]sx?|rs|py|sh)$/;

/** The icon of a file, from its MIME type and its extension. */
export function fileIcon(mimeType = "", filename = ""): IconName {
	const extension = filename.split(".").pop()?.toLowerCase() ?? "";
	if (mimeType.startsWith("image/")) return "image";
	if (mimeType.startsWith("audio/")) return "waveform";
	if (mimeType.startsWith("video/")) return "play";
	if (/zip|x-tar/.test(mimeType) || ARCHIVE.test(extension)) return "archive";
	if (CODE.test(extension)) return "code";
	return "file";
}
