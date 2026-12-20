// ── MCP App views and design tool cards ─────────────────────
//
// An MCP tool whose definition names a `ui://` resource gets its view shown
// inline, through the same render-origin frame host as designs.

import { signal } from "@preact/signals";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { Notice } from "../../../../components/ui/Notice";
import { Loading } from "../../../../components/ui/States";
import { sendRpc } from "../../../../helpers";
import { locale, useTranslation } from "../../../../i18n";
import { isRecord } from "../../../../is-record";
import { reasonOf } from "../../../../refusal";
import { activeSessionKey } from "../../../../stores/session-store";
import { AppLinkDialog, type LinkPrompt } from "../../canvas/AppLinkDialog";
import { stageFrame } from "../../canvas/api";
import { type AppViewSource, routeViewMessage } from "../../canvas/mcp-app-actions";
import { ActionGate, type HostContext } from "../../canvas/mcp-app-host";
import { SandboxFrame } from "../../canvas/SandboxFrame";
import { frameSubject, openDesign, openFrame, paneOpen, paneView } from "../../canvas/store";
import type { FrameNetwork } from "../../canvas/types";
import type { ToolItem } from "../model";
import { str } from "./shared";

/** `mcp__<server>__<tool>` split into its parts. */
export function mcpToolParts(name: string): { server: string; tool: string } | null {
	if (!name.startsWith("mcp__")) return null;
	const rest = name.slice(5);
	const split = rest.indexOf("__");
	if (split <= 0) return null;
	return { server: rest.slice(0, split), tool: rest.slice(split + 2) };
}

/** `ui://` resource of each `server/tool`, once the server's tools are known. */
const appResources = signal<Record<string, string | null>>({});
const requestedServers = new Set<string>();

function uiResourceUri(def: unknown): string | null {
	if (!(isRecord(def) && isRecord(def._meta))) return null;
	const meta = def._meta;
	const nested = isRecord(meta.ui) ? str(meta.ui.resourceUri) : "";
	const uri = nested || str(meta["ui/resourceUri"]);
	return uri.startsWith("ui://") ? uri : null;
}

async function loadServerTools(server: string): Promise<void> {
	const res = await sendRpc<unknown[]>("mcp.tools", { name: server });
	const defs = res.ok && Array.isArray(res.payload) ? res.payload : [];
	const next = { ...appResources.value };
	for (const def of defs) {
		if (isRecord(def) && typeof def.name === "string") next[`${server}/${def.name}`] = uiResourceUri(def);
	}
	appResources.value = next;
}

/** The view URI of an MCP tool call, or null; starts the lookup on first use. */
export function mcpAppUri(item: ToolItem): string | null {
	const parts = mcpToolParts(item.name);
	if (!parts) return null;
	if (!requestedServers.has(parts.server)) {
		requestedServers.add(parts.server);
		void loadServerTools(parts.server);
	}
	return appResources.value[`${parts.server}/${parts.tool}`] ?? null;
}

interface UiResource {
	html: string;
	uiMeta?: { csp?: { connectDomains?: unknown; resourceDomains?: unknown } };
}

function stringList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function declaredNetwork(resource: UiResource): FrameNetwork {
	const csp = resource.uiMeta?.csp;
	return { connectDomains: stringList(csp?.connectDomains), resourceDomains: stringList(csp?.resourceDomains) };
}

function currentTheme(): "light" | "dark" {
	return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

interface McpAppViewProps {
	item: ToolItem;
	uri: string;
	/** Fill the pane instead of sizing to the view's reported height. */
	fill?: boolean;
}

export function McpAppView({ item, uri, fill = false }: McpAppViewProps) {
	const { t } = useTranslation("canvas");
	const parts = mcpToolParts(item.name);
	const [url, setUrl] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [height, setHeight] = useState(240);
	const frameRef = useRef<HTMLIFrameElement | null>(null);
	const gateRef = useRef(new ActionGate());
	const [linkPrompt, setLinkPrompt] = useState<LinkPrompt | null>(null);

	useEffect(() => {
		if (!parts) return;
		let cancelled = false;
		void (async () => {
			const res = await sendRpc<UiResource>("mcp.apps.resource", { server: parts.server, uri });
			if (cancelled) return;
			if (!(res.ok && res.payload?.html)) {
				setError(reasonOf(res.error));
				return;
			}
			try {
				const link = await stageFrame("mcp-app", res.payload.html, declaredNetwork(res.payload));
				if (!cancelled) setUrl(link.url);
			} catch (stageError) {
				if (!cancelled) setError(reasonOf(stageError));
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [parts?.server, uri]);

	const onFrame = useCallback((frame: HTMLIFrameElement | null) => {
		frameRef.current = frame;
	}, []);

	if (!parts) return null;
	if (error) {
		return (
			<Notice compact tone="error">
				{t("appUnavailable", { error })}
			</Notice>
		);
	}
	if (!url) return <Loading label={t("appLoading")} />;

	const context: HostContext = {
		theme: currentTheme(),
		locale: locale.value,
		toolName: parts.tool,
		arguments: Object.fromEntries(Object.entries(item.args).filter(([key]) => !key.startsWith("_"))),
		result: item.result,
	};
	const source: AppViewSource = {
		server: parts.server,
		sessionKey: activeSessionKey.value || null,
		confirmLink: (link) => new Promise<boolean>((resolve) => setLinkPrompt({ url: link, resolve })),
	};
	const onMessage = (event: MessageEvent) => {
		const target = frameRef.current?.contentWindow;
		if (!target) return;
		routeViewMessage(event.data, {
			context,
			source,
			gate: gateRef.current,
			// Opaque-origin views can only be reached with "*"; the frame
			// identity was checked on the incoming message.
			post: (out) => target.postMessage(out, "*"),
			resize: setHeight,
		});
	};
	const dialog = <AppLinkDialog prompt={linkPrompt} server={parts.server} onDone={() => setLinkPrompt(null)} />;
	const frame = (
		<SandboxFrame
			src={url}
			title={t("appTitle", { tool: parts.tool })}
			className={fill ? "canvas-frame" : "inline-frame"}
			style={fill ? undefined : { height: `${height}px` }}
			onMessage={onMessage}
			onFrame={onFrame}
			lazy={!fill}
			testId={fill ? "canvas-app-frame" : "mcp-app-frame"}
		/>
	);
	if (fill)
		return (
			<>
				{frame}
				{dialog}
			</>
		);
	const shown = paneOpen.value && paneView.value === "preview" && frameSubject.value?.key === item.id;
	return (
		<div className="flex flex-col gap-2">
			<Button
				size="sm"
				icon="pane"
				pressed={shown}
				className="self-start"
				onClick={() =>
					openFrame({ kind: "app", key: item.id, sessionKey: activeSessionKey.value, item, uri, title: parts.tool })
				}
			>
				{t("openAppInPane")}
			</Button>
			{frame}
			{dialog}
		</div>
	);
}

/** Button on design tool cards that shows the design in the pane. */
export function OpenDesignButton({ designId }: { designId: string }) {
	const { t } = useTranslation("canvas");
	return (
		<Button size="sm" icon="pane" className="self-start" onClick={() => void openDesign(designId)}>
			{t("openDesign")}
		</Button>
	);
}
