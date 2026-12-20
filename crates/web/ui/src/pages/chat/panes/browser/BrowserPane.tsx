// ── Browser pane: live view of the agent's browser ──────────
//
// Frames come from the CDP screencast of the page the agent's `browser`
// tool uses for this chat. Watching is passive; "Take control" pauses the
// agent's browser actions on the server, forwards pointer and keyboard input
// and enables the address bar until "Hand back" or the pane closes.

import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { classNames } from "../../../../components/ui/class-names";
import { useNarrow } from "../../../../components/ui/hooks";
import { IconButton } from "../../../../components/ui/IconButton";
import { Input } from "../../../../components/ui/Input";
import { Notice } from "../../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { tipAttributes } from "../../../../components/ui/Tooltip";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { wsUrl } from "../composer";
import { Disconnected } from "../devices/Disconnected";

type ViewState = "connecting" | "idle" | "live" | "unavailable" | "closed";

interface Frame {
	data: string;
	deviceWidth: number;
	deviceHeight: number;
}

interface Location {
	url: string;
	title: string;
	canGoBack: boolean;
	canGoForward: boolean;
}

const EMPTY_LOCATION: Location = { url: "", title: "", canGoBack: false, canGoForward: false };

/** CDP modifier bits: Alt 1, Ctrl 2, Meta 4, Shift 8. */
function modifiers(event: MouseEvent | KeyboardEvent): number {
	return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
}

/** Under this width, the address takes a line of its own. */
const ROOM_FOR_ONE_LINE = 460;

const BUTTONS = ["left", "middle", "right"] as const;

export function BrowserPane({ sessionKey, visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const socketRef = useRef<WebSocket | null>(null);
	const imageRef = useRef<HTMLImageElement>(null);
	const frameRef = useRef<Frame | null>(null);
	const [state, setState] = useState<ViewState>("connecting");
	const [frameSrc, setFrameSrc] = useState<string | null>(null);
	const [location, setLocation] = useState<Location>(EMPTY_LOCATION);
	const [address, setAddress] = useState("");
	const [canControl, setCanControl] = useState(false);
	const [controlling, setControlling] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [attempt, setAttempt] = useState(0);
	const paneRef = useRef<HTMLDivElement>(null);
	const isNarrow = useNarrow(paneRef, ROOM_FOR_ONE_LINE);

	useEffect(() => {
		if (!visible) return;
		setState("connecting");
		setFrameSrc(null);
		setControlling(false);
		setError(null);
		const socket = new WebSocket(
			wsUrl("/api/browser/view/ws", {
				session: sessionKey,
				max_width: Math.round(window.innerWidth * (window.devicePixelRatio || 1)),
				max_height: Math.round(window.innerHeight * (window.devicePixelRatio || 1)),
			}),
		);
		socketRef.current = socket;
		socket.onmessage = (event) => {
			const message = JSON.parse(String(event.data)) as { type: string } & Partial<Frame & Location> & {
					canControl?: boolean;
					held?: boolean;
					message?: string;
				};
			switch (message.type) {
				case "ready":
					setCanControl(Boolean(message.canControl));
					break;
				case "unavailable":
					setState("unavailable");
					break;
				case "idle":
					setState("idle");
					setFrameSrc(null);
					break;
				case "frame":
					frameRef.current = message as Frame;
					setFrameSrc(`data:image/jpeg;base64,${message.data}`);
					setState("live");
					break;
				case "location": {
					const next = { ...EMPTY_LOCATION, ...message } as Location;
					setLocation(next);
					setAddress(next.url);
					break;
				}
				case "control":
					setControlling(Boolean(message.held));
					break;
				case "error":
					setError(message.message ?? null);
					break;
			}
		};
		socket.onclose = () => {
			setControlling(false);
			setFrameSrc(null);
			setState((current) => (current === "unavailable" ? current : "closed"));
		};
		return () => {
			// Its end comes once another stream may be loading.
			socket.onmessage = null;
			socket.onclose = null;
			socket.close();
			socketRef.current = null;
		};
	}, [sessionKey, visible, attempt]);

	const send = (payload: unknown) => {
		const socket = socketRef.current;
		if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
	};
	const navigate = (navigation: Record<string, string>) => send({ type: "navigate", navigation });

	const pagePoint = (event: MouseEvent): { x: number; y: number } | null => {
		const image = imageRef.current;
		const frame = frameRef.current;
		if (!(image && frame)) return null;
		const rect = image.getBoundingClientRect();
		return {
			x: ((event.clientX - rect.left) / rect.width) * frame.deviceWidth,
			y: ((event.clientY - rect.top) / rect.height) * frame.deviceHeight,
		};
	};

	const pointer = (kind: "down" | "up" | "move", event: MouseEvent) => {
		if (!controlling) return;
		const point = pagePoint(event);
		if (!point) return;
		if (kind === "down") (event.currentTarget as HTMLElement).focus();
		send({
			type: "input",
			input: {
				type: "pointer",
				kind,
				...point,
				button: kind === "move" ? "none" : (BUTTONS[event.button] ?? "left"),
				click_count: event.detail || 1,
				modifiers: modifiers(event),
			},
		});
	};

	const wheel = (event: WheelEvent) => {
		if (!controlling) return;
		event.preventDefault();
		const point = pagePoint(event);
		if (!point) return;
		send({
			type: "input",
			input: { type: "pointer", kind: "wheel", ...point, delta_x: event.deltaX, delta_y: event.deltaY },
		});
	};

	const key = (kind: "down" | "up", event: KeyboardEvent) => {
		if (!controlling) return;
		event.preventDefault();
		send({
			type: "input",
			input: { type: "key", kind, key: event.key, code: event.code, modifiers: modifiers(event) },
		});
	};

	const isLive = state === "live";
	const addressField = (
		<Input
			size="sm"
			className="side-browser__address"
			aria-label={t("address")}
			value={address}
			placeholder={t("addressPlaceholder")}
			onInput={setAddress}
		/>
	);

	return (
		<div ref={paneRef} className="side-pane">
			{isLive || controlling ? (
				<form
					className="side-pane__bar"
					onSubmit={(event) => {
						event.preventDefault();
						if (address.trim()) navigate({ action: "goto", url: address });
					}}
				>
					{controlling ? (
						<>
							{isNarrow ? <div className="side-browser__line">{addressField}</div> : null}
							<IconButton
								icon="chevron-left"
								label={t("back")}
								disabled={!location.canGoBack}
								onClick={() => navigate({ action: "back" })}
							/>
							<IconButton
								icon="chevron-right"
								label={t("forward")}
								disabled={!location.canGoForward}
								onClick={() => navigate({ action: "forward" })}
							/>
							<IconButton
								icon="refresh"
								label={t("reload")}
								disabled={!isLive}
								onClick={() => navigate({ action: "reload" })}
							/>
							{isNarrow ? null : addressField}
						</>
					) : (
						<span className="side-browser__address truncate" {...tipAttributes(location.url, location.url)}>
							{location.url || t("browserView")}
						</span>
					)}
					{canControl ? (
						<Button
							size="sm"
							className="ml-auto"
							variant={controlling ? "primary" : "neutral"}
							pressed={controlling}
							onClick={() => send({ type: controlling ? "release_control" : "take_control" })}
						>
							{controlling ? t("releaseControl") : t("takeControl")}
						</Button>
					) : null}
				</form>
			) : null}
			{controlling ? (
				<div className="side-pane__notice" role="status">
					<Notice tone="warn" compact>
						{t("controlBanner")}
					</Notice>
				</div>
			) : null}
			{error ? (
				<Notice className="side-pane__notice" tone="error" compact>
					{error}
				</Notice>
			) : null}
			<div className="side-pane__body side-browser__stage">
				{state === "connecting" ? <Loading block /> : null}
				{state === "idle" ? (
					<EmptyState icon="globe" title={t("browserIdle")}>
						{t("browserIdleHint")}
					</EmptyState>
				) : null}
				{state === "unavailable" ? <EmptyState icon="globe" title={t("browserUnavailable")} /> : null}
				{state === "closed" ? <Disconnected icon="globe" onReconnect={() => setAttempt(attempt + 1)} /> : null}
				{frameSrc ? (
					<img
						ref={imageRef}
						src={frameSrc}
						alt={location.title || t("browserView")}
						className={classNames("side-browser__frame", controlling && "is-controlled")}
						data-testid="browser-frame"
						data-takes-keys={controlling || undefined}
						draggable={false}
						tabIndex={controlling ? 0 : -1}
						onMouseDown={(event) => pointer("down", event)}
						onMouseUp={(event) => pointer("up", event)}
						onMouseMove={(event) => pointer("move", event)}
						onWheel={wheel}
						onKeyDown={(event) => key("down", event)}
						onKeyUp={(event) => key("up", event)}
						onContextMenu={(event) => controlling && event.preventDefault()}
					/>
				) : null}
			</div>
		</div>
	);
}
