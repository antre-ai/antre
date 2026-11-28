// ── URL filtering for rendered markdown ─────────────────────
//
// Model output is untrusted: only web, mail and in-page links are clickable,
// and only web images load.

export function safeHref(href: string | null | undefined): string | null {
	const trimmed = (href ?? "").trim();
	return /^(https?:|mailto:|#)/i.test(trimmed) ? trimmed : null;
}

export function safeImageSrc(src: string | null | undefined): string | null {
	const trimmed = (src ?? "").trim();
	return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}
