// ── HTML entities in markdown text ──────────────────────────
//
// Marked keeps entities such as `&amp;` in its text tokens and lets its HTML
// renderer pass them through. Components render text nodes, so the entities
// are decoded here instead.

const NAMED: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	copy: "©",
	reg: "®",
	trade: "™",
	hellip: "…",
	mdash: "—",
	ndash: "–",
	laquo: "«",
	raquo: "»",
	ldquo: "“",
	rdquo: "”",
	lsquo: "‘",
	rsquo: "’",
	middot: "·",
	times: "×",
	divide: "÷",
	deg: "°",
	euro: "€",
};

const ENTITY = /&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});/gi;

function fromCodePoint(code: number): string | null {
	if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null;
	return String.fromCodePoint(code);
}

export function decodeEntities(text: string): string {
	if (!text.includes("&")) return text;
	return text.replace(ENTITY, (match, body: string) => {
		if (body[0] !== "#") return NAMED[body.toLowerCase()] ?? match;
		const code =
			body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
		return fromCodePoint(code) ?? match;
	});
}
