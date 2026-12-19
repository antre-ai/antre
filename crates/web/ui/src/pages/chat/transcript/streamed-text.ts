// ── The text of a reply seen in two parts ───────────────────

/** Below this many letters, finding the live pieces in the reply may be chance: a word said twice. */
const SURE_MATCH_LETTERS = 16;

/** Where the word characters of `text` end once `count` of them are passed, with the spaces that follow. */
function afterLetters(text: string, count: number): number {
	let seen = 0;
	for (let index = 0; index < text.length; index++) {
		if (/\s/.test(text[index])) continue;
		if (seen === count) return index;
		seen += 1;
	}
	return text.length;
}

function lettersBefore(known: string, seen: string): number {
	const place = seen.length >= SURE_MATCH_LETTERS ? known.lastIndexOf(seen) : -1;
	if (place >= 0) return place;
	let shared = Math.min(known.length, seen.length);
	while (shared > 0 && !known.endsWith(seen.slice(0, shared))) shared -= 1;
	return known.length - shared;
}

/**
 * What a reply said before `seen`, the pieces that arrived live. `known` is the
 * reply as the server had it at some point: it ends inside `seen`, right before
 * it, or one piece after it, as the server notes a piece before it sends it.
 * Spaces do not count, as the page drops those that stand alone.
 */
export function textBefore(known: string, seen: string): string {
	const knownLetters = known.replace(/\s/g, "");
	const seenLetters = seen.replace(/\s/g, "");
	const before = known.slice(0, afterLetters(known, lettersBefore(knownLetters, seenLetters)));
	const gap = seen.slice(0, seen.length - seen.trimStart().length);
	return gap && before.endsWith(gap) ? before.slice(0, -gap.length) : before;
}
