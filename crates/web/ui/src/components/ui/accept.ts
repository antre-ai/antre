// The `accept` of a file input, which the browser applies to its picker but not
// to what is dropped on the page.

/** Whether `file` is of a kind that `accept` names: ".tar.gz", "image/png" or "image/*". */
export function isAccepted(file: Pick<File, "name" | "type">, accept: string | undefined): boolean {
	const kinds = (accept ?? "")
		.toLowerCase()
		.split(",")
		.map((kind) => kind.trim())
		.filter(Boolean);
	if (kinds.length === 0) return true;
	const name = file.name.toLowerCase();
	const type = file.type.toLowerCase();
	return kinds.some((kind) => {
		if (kind.startsWith(".")) return name.endsWith(kind);
		return kind.endsWith("/*") ? type.startsWith(kind.slice(0, -1)) : type === kind;
	});
}
