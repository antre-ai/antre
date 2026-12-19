// Searching in short texts on the page: names of settings, of sessions.

/** Lower case, without accents and with one kind of apostrophe: "theme" finds "Thème". */
export function searchable(text: string): string {
	return text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.replace(/[\u2018\u2019]/g, "'")
		.toLowerCase();
}

/** Whether each word of `query` is in one of `texts`. An empty query is in all of them. */
export function textsMatch(query: string, texts: ReadonlyArray<string | null | undefined>): boolean {
	const text = searchable(texts.filter(Boolean).join("\n"));
	return searchable(query)
		.split(/\s+/)
		.every((word) => text.includes(word));
}
