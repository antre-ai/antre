// Paths of the Files page: relative to its root, with "/" and no leading slash.

export function normalizePath(path: string): string {
	const parts: string[] = [];
	for (const part of path.replaceAll("\\", "/").split("/")) {
		if (!part || part === ".") continue;
		if (part === "..") {
			parts.pop();
			continue;
		}
		parts.push(part);
	}
	return parts.join("/");
}

export function joinPath(parent: string, child: string): string {
	return normalizePath(parent ? `${parent}/${child}` : child);
}

export function parentPath(path: string): string {
	const parts = normalizePath(path).split("/").filter(Boolean);
	parts.pop();
	return parts.join("/");
}

export function validName(name: string): boolean {
	const trimmed = name.trim();
	return Boolean(trimmed && trimmed !== "." && trimmed !== ".." && !trimmed.includes("/") && !trimmed.includes("\\"));
}

export function breadcrumbParts(path: string): Array<{ label: string; path: string }> {
	const parts = normalizePath(path).split("/").filter(Boolean);
	return parts.map((label, index) => ({ label, path: parts.slice(0, index + 1).join("/") }));
}
