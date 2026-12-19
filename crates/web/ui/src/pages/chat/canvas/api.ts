// ── Typed wrappers around the `canvas.*` RPC namespace ───────────

import { callRpc } from "../../../helpers";
import { absoluteUrl, separateOriginReachable } from "./render-origin";
import type {
	Design,
	DesignArtifacts,
	DesignComment,
	DesignVersion,
	ExportFormat,
	FrameKind,
	FrameNetwork,
	PickedElement,
	PreviewLink,
	PublishedLink,
} from "./types";

/** Where links should point: the host name the user typed, and the render origin this page reaches. */
async function linkTarget(): Promise<{ host: string; separate: boolean }> {
	return { host: location.host, separate: await separateOriginReachable() };
}

async function withAbsoluteUrl<T extends { url: string }>(link: Promise<T>): Promise<T> {
	const resolved = await link;
	return { ...resolved, url: absoluteUrl(resolved.url) };
}

export async function listDesigns(sessionKey: string): Promise<Design[]> {
	const payload = await callRpc<{ designs: Design[] }>("canvas.list", { sessionKey, limit: 50 });
	return payload.designs;
}

/** Designs of a session (created or edited there) or of a project. */
export async function listArtifacts(filter: { sessionKey?: string; projectId?: string }): Promise<DesignArtifacts[]> {
	const payload = await callRpc<{ entries: DesignArtifacts[] }>("canvas.artifacts", { ...filter, limit: 100 });
	return payload.entries;
}

export async function getDesign(designId: string): Promise<{ design: Design; versions: DesignVersion[] }> {
	return callRpc("canvas.get", { designId });
}

export async function previewUrl(designId: string, version: number | null): Promise<PreviewLink> {
	const target = await linkTarget();
	return withAbsoluteUrl(
		callRpc<PreviewLink>("canvas.preview_url", { designId, version: version ?? undefined, ...target }),
	);
}

export async function revertTo(designId: string, version: number): Promise<DesignVersion> {
	const payload = await callRpc<{ version: DesignVersion }>("canvas.revert", { designId, version });
	return payload.version;
}

export async function publishDesign(
	designId: string,
	version: number | null,
	visibility: "public" | "private",
): Promise<PublishedLink> {
	const target = await linkTarget();
	return withAbsoluteUrl(
		callRpc<PublishedLink>("canvas.publish", { designId, version: version ?? undefined, visibility, ...target }),
	);
}

export async function stageFrame(kind: FrameKind, html: string, network?: FrameNetwork): Promise<PreviewLink> {
	const target = await linkTarget();
	return withAbsoluteUrl(callRpc<PreviewLink>("canvas.stage", { kind, html, network: network ?? {}, ...target }));
}

export async function listComments(designId: string, version: number | null): Promise<DesignComment[]> {
	const payload = await callRpc<{ comments: DesignComment[] }>("canvas.comments.list", {
		designId,
		version: version ?? undefined,
	});
	return payload.comments;
}

export async function addComment(
	designId: string,
	version: number | null,
	element: PickedElement,
	body: string,
): Promise<DesignComment> {
	const payload = await callRpc<{ comment: DesignComment }>("canvas.comments.add", {
		designId,
		version: version ?? undefined,
		mid: element.mid,
		selector: element.selector,
		elementText: element.text,
		x: element.rect.x,
		y: element.rect.y,
		body,
	});
	return payload.comment;
}

export async function resolveComments(designId: string, commentIds: string[]): Promise<number> {
	const payload = await callRpc<{ resolved: number }>("canvas.comments.resolve", { designId, commentIds });
	return payload.resolved;
}

export async function deleteComment(designId: string, commentId: string): Promise<boolean> {
	const payload = await callRpc<{ deleted: boolean }>("canvas.comments.delete", { designId, commentId });
	return payload.deleted;
}

/** REST download URL of an export (same-origin, cookie-authenticated). */
export function exportUrl(designId: string, format: ExportFormat, version: number | null): string {
	const query = version ? `?version=${version}` : "";
	return `/api/canvas/designs/${encodeURIComponent(designId)}/export/${format}${query}`;
}
