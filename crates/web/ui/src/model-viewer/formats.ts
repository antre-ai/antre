// ── 3D model files: formats, paths and resource URLs ────────

export type ModelFormat = "gltf" | "glb" | "obj" | "stl" | "fbx";

const FORMATS: Record<string, ModelFormat> = {
	gltf: "gltf",
	glb: "glb",
	obj: "obj",
	stl: "stl",
	fbx: "fbx",
};

/** Model format of a file name, or `null` when it is not a model. */
export function modelFormat(path: string): ModelFormat | null {
	const name = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
	const dot = name.lastIndexOf(".");
	if (dot <= 0) return null;
	return FORMATS[name.slice(dot + 1)] ?? null;
}

export function isModelPath(path: string): boolean {
	return modelFormat(path) !== null;
}

/** Model file paths named in free text (tool arguments, answers), in order, without repeats. */
export function findModelPaths(text: string): string[] {
	const found: string[] = [];
	for (const match of text.matchAll(
		/(?:^|[\s"'`(=:])((?:~|\.{1,2})?[\w@+-]*(?:\/[\w@+.-]+)*\.(?:glb|gltf|obj|stl|fbx))(?=$|[\s"'`),;:.!?])/gi,
	)) {
		const path = match[1];
		if (path.includes("://") || found.includes(path)) continue;
		found.push(path);
	}
	return found;
}

/** URL of a workspace file through the model route. */
export function rawUrl(sessionKey: string, path: string): string {
	const params = new URLSearchParams({ session: sessionKey, path });
	return `/api/workspace/raw?${params.toString()}`;
}

/** Any workspace file as an attachment, whatever its type. */
export function rawDownloadUrl(sessionKey: string, path: string): string {
	return `${rawUrl(sessionKey, path)}&download=true`;
}

/** Directory part of a path, with its trailing slash ("" at the root). */
export function directoryOf(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash < 0 ? "" : path.slice(0, slash + 1);
}

/** A data: URL that loads as nothing, for resources a model may not reach. */
export const BLOCKED_URL = "data:application/octet-stream;base64,";

/**
 * Where the viewer may load a resource a model names: embedded `data:` and
 * the loaders' own `blob:` URLs as they are, relative names next to the
 * model through the workspace route, anything else (other hosts, `file:`,
 * root-relative paths) nowhere.
 */
export function resolveResource(sessionKey: string, modelPath: string, url: string): string {
	if (url.startsWith("data:") || url.startsWith("blob:")) return url;
	if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("//") || url.startsWith("/")) return BLOCKED_URL;
	let name = url;
	try {
		name = decodeURIComponent(url);
	} catch {
		return BLOCKED_URL;
	}
	const parts: string[] = [];
	for (const part of `${directoryOf(modelPath)}${name}`.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (parts.length === 0) return BLOCKED_URL;
			parts.pop();
			continue;
		}
		parts.push(part);
	}
	const absolute = modelPath.startsWith("/") ? `/${parts.join("/")}` : parts.join("/");
	return rawUrl(sessionKey, absolute);
}
