const CLAWHUB = "clawhub:";

/** github.com/{owner}.png leads to the picture of a user or an organization; the CSP allows both domains. */
export function repoAvatarUrl(source: string): string {
	if (source.startsWith(CLAWHUB)) return "https://clawhub.ai/favicon.ico";
	return `https://github.com/${source.split("/")[0]}.png?size=40`;
}

export function repoHref(source: string): string {
	if (source.startsWith(CLAWHUB)) return `https://clawhub.ai/skills/${source.slice(CLAWHUB.length)}`;
	if (/^https?:\/\//.test(source)) return source;
	return `https://github.com/${source}`;
}
