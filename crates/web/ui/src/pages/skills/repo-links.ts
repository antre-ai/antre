/** The account that holds a repository, from its address or its short name. */
export function repoOwner(source: string): string {
	return source.replace(/^\w+:\/\/[^/]+\//, "").split("/")[0];
}

/** github.com/{owner}.png leads to the picture of a user or an organization; the CSP allows both domains. */
export function repoPicture(source: string): string {
	return `https://github.com/${repoOwner(source)}.png?size=64`;
}

export function repoHref(source: string): string {
	if (/^https?:\/\//.test(source)) return source;
	return `https://github.com/${source}`;
}
