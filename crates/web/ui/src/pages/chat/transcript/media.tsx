// ── Files, pictures, recordings and places in the thread ────

import type { TargetedMouseEvent } from "preact";
import { createPortal } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ButtonLink } from "../../../components/ui/Button";
import { Dialog } from "../../../components/ui/Dialog";
import { ExternalLink } from "../../../components/ui/ExternalLink";
import { Icon } from "../../../components/ui/Icon";
import { IconLink } from "../../../components/ui/IconButton";
import { cutTipAttributes, tipAttributes } from "../../../components/ui/Tooltip";
import { isPhone } from "../../../components/ui/viewport";
import { fileIcon } from "../../../file-icon";
import { formatBytes } from "../../../format";
import { renderAudioPlayer } from "../../../helpers";
import { t, useTranslation } from "../../../i18n";
import { sessionMediaUrl } from "../../../session-media";
import type { MapLinks, MapPoint, ToolResult } from "../../../types/ws-events";
import { openDocumentInDock } from "../panes/files/preview";

// ── Recordings ──────────────────────────────────────────────

/** The waveform player draws itself: this only gives it a place. */
export function VoicePlayer({ src, autoplay = false }: { src: string; autoplay?: boolean }) {
	const slotRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const slot = slotRef.current;
		if (!slot) return;
		slot.replaceChildren();
		renderAudioPlayer(slot, src, autoplay);
	}, [src]);
	return <div ref={slotRef} />;
}

// ── Files ───────────────────────────────────────────────────

interface FileCardProps {
	sessionKey: string;
	src: string;
	name: string;
	mimeType?: string;
	sizeBytes?: number;
}

/** A file the user sent or the agent gave: what it is, then open or download. */
export function FileCard({ sessionKey, src, name, mimeType, sizeBytes }: FileCardProps) {
	const { t } = useTranslation("chat");
	const downloadRef = useRef<HTMLSpanElement>(null);
	const icon = fileIcon(mimeType, name);
	const open = () => {
		const shown = openDocumentInDock({ sessionKey, url: src, name, mimeType: mimeType || undefined });
		if (!shown) downloadRef.current?.querySelector("a")?.click();
	};
	return (
		<div className="document-container" data-testid="file-card">
			<span className="document-icon" data-icon={icon}>
				<Icon name={icon} />
			</span>
			<div className="document-info">
				<span className="document-filename" {...cutTipAttributes(name)}>
					{name}
				</span>
				{sizeBytes ? <span className="document-size">{formatBytes(sizeBytes)}</span> : null}
			</div>
			<Button size="sm" onClick={open}>
				{t("media.open")}
			</Button>
			<span ref={downloadRef} className="contents">
				<IconLink icon="download" label={t("settings:files.download")} href={src} download={name} />
			</span>
		</div>
	);
}

// ── Screenshots ─────────────────────────────────────────────

const SCREENSHOT_FILE = "screenshot.png";
/** A name of its own for each picture saved. */
function nameScreenshot(event: TargetedMouseEvent<HTMLAnchorElement>): void {
	event.currentTarget.download = `screenshot-${Date.now()}.png`;
}

/** The two paddings of a dialog's body. */
const DIALOG_PADDING_PX = 40;

/** Live results carry base64 data; the history carries the path of a stored file. */
function screenshotSrc(screenshot: string, sessionKey: string): string {
	if (screenshot.startsWith("data:")) return screenshot;
	const isStoredPath = screenshot.length < 512 && /\.(png|jpe?g|webp|gif)$/i.test(screenshot);
	return isStoredPath ? sessionMediaUrl(sessionKey, screenshot) : `data:image/png;base64,${screenshot}`;
}

interface ScreenshotProps {
	src: string;
	/** Pixels of the picture for one on screen, on a HiDPI browser. */
	scale: number;
}

/** A small picture that opens at its real size. */
export function Screenshot({ src, scale }: ScreenshotProps) {
	const { t } = useTranslation("chat");
	const [open, setOpen] = useState(false);
	const [width, setWidth] = useState(0);
	const close = () => setOpen(false);
	return (
		<div className="screenshot">
			<button
				type="button"
				className="screenshot-thumbnail"
				{...tipAttributes(t("media.fullSize"), t("media.screenshot"))}
				aria-haspopup="dialog"
				onClick={() => setOpen(true)}
			>
				<img
					src={src}
					alt={t("media.screenshot")}
					onLoad={(event) => setWidth(Math.round(event.currentTarget.naturalWidth / scale))}
				/>
			</button>
			<IconLink
				icon="download"
				label={t("media.downloadScreenshot")}
				href={src}
				download={SCREENSHOT_FILE}
				onClick={nameScreenshot}
			/>
			{createPortal(
				<Dialog
					open={open}
					onClose={close}
					title={t("media.screenshot")}
					size="xl"
					style={width && !isPhone() ? { width: `min(${width + DIALOG_PADDING_PX}px, calc(100vw - 80px))` } : undefined}
					footer={
						<>
							<Button onClick={close}>{t("common:actions.close")}</Button>
							<ButtonLink icon="download" href={src} download={SCREENSHOT_FILE} onClick={nameScreenshot}>
								{t("settings:files.download")}
							</ButtonLink>
						</>
					}
				>
					<img className="screenshot-full" src={src} alt={t("media.screenshot")} />
				</Dialog>,
				document.body,
			)}
		</div>
	);
}

// ── Places ──────────────────────────────────────────────────

const MAP_PROVIDERS = ["url", "google_maps", "apple_maps", "openstreetmap"] as const;

function mapUrl(links: MapLinks | undefined): string {
	for (const provider of MAP_PROVIDERS) {
		const url = links?.[provider];
		if (typeof url === "string" && url.trim()) return url.trim();
	}
	return "";
}

function pointName(point: MapPoint, index: number): string {
	const label = typeof point.label === "string" ? point.label.trim() : "";
	if (label) return label;
	const { latitude, longitude } = point;
	if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
		return `${latitude?.toFixed(5)}, ${longitude?.toFixed(5)}`;
	}
	return t("chat:media.location", { index: index + 1 });
}

/** "Tartine Bakery ⭐4.7 - Open till 4PM": the name, then what the map says of it. */
function splitPlace(text: string): { name: string; note: string } {
	const star = text.indexOf("\u2B50");
	const name = star > 0 ? text.slice(0, star).trim() : "";
	return name ? { name, note: text.slice(star).trim() } : { name: text, note: "" };
}

function MapLink({ url, place }: { url: string; place: string }) {
	const { name, note } = splitPlace(place);
	return (
		<li>
			<ExternalLink href={url} title={t("chat:media.openInMaps", { place })}>
				{name}
			</ExternalLink>
			{note ? <span className="map-link-note">{note}</span> : null}
		</li>
	);
}

function MapPlaces({ result }: { result: ToolResult }) {
	const label = typeof result.label === "string" ? result.label.trim() : "";
	const points = Array.isArray(result.points)
		? result.points.filter((point) => point && typeof point === "object")
		: [];
	const places = points.flatMap((point, index) => {
		const url = mapUrl(point.map_links);
		if (!url) return [];
		// One point alone takes the name of the whole search.
		const own = points.length > 1 ? pointName(point, index) : point.label?.trim() || label;
		return [{ url, place: own || t("chat:media.openMap") }];
	});
	if (places.length === 0) {
		const url = mapUrl(result.map_links);
		if (url) places.push({ url, place: label || t("chat:media.openMap") });
	}
	if (places.length === 0) return null;
	return (
		<ul className="map-links">
			{places.map((entry, index) => (
				<MapLink key={`${index}-${entry.url}`} {...entry} />
			))}
		</ul>
	);
}

// ── What a tool call gave ───────────────────────────────────

/** The picture, the file and the places of a tool's result. */
export function ToolMedia({ result, sessionKey }: { result: ToolResult; sessionKey: string }) {
	const { screenshot, document_ref: documentRef } = result;
	return (
		<>
			{screenshot ? (
				<Screenshot src={screenshotSrc(screenshot, sessionKey)} scale={result.screenshot_scale || 1} />
			) : null}
			{documentRef ? (
				<FileCard
					sessionKey={sessionKey}
					src={sessionMediaUrl(sessionKey, documentRef)}
					name={result.filename || documentRef.split("/").pop() || documentRef}
					mimeType={result.mime_type}
					sizeBytes={result.size_bytes}
				/>
			) : null}
			<MapPlaces result={result} />
		</>
	);
}

/** Whether a result has something for `ToolMedia` to show. */
export function hasToolMedia(result: ToolResult): boolean {
	return !!(result.screenshot || result.document_ref || result.map_links || result.points?.length);
}
